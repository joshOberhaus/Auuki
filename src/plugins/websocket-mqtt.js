// WebSocket MQTT Plugin
//
// Publishes live training data (power, power target, cadence, heart rate,
// speed, etc.) to an MQTT broker via WebSocket.
//
// Topics published (all prefixed by the configured topic prefix, default "auuki"):
//   <prefix>/power              – current power (W)
//   <prefix>/powerTarget        – ERG power target (W)
//   <prefix>/powerTargetPercent – power target as % of FTP
//   <prefix>/power1s            – 1-second averaged power (W)
//   <prefix>/power3s            – 3-second averaged power (W)
//   <prefix>/cadence            – cadence (rpm)
//   <prefix>/heartRate          – heart rate (bpm)
//   <prefix>/speed              – speed (m/s)

import { xf, exists } from '../functions.js';
import { LocalStorageItem } from '../storage/local-storage.js';

// ---------------------------------------------------------------------------
// Low-level MQTT-over-WebSocket client (MQTT 3.1.1, QoS 0 publish only)
// ---------------------------------------------------------------------------
function MQTTClient(args = {}) {
    const clientId = 'auuki_' + Math.random().toString(16).slice(2, 10);

    let ws        = null;
    let connected = false;
    let connecting = false;

    function encodeString(str) {
        const encoded = new TextEncoder().encode(str);
        const bytes   = new Uint8Array(2 + encoded.length);
        bytes[0] = (encoded.length >> 8) & 0xFF;
        bytes[1] = encoded.length & 0xFF;
        bytes.set(encoded, 2);
        return bytes;
    }

    function encodeRemainingLength(length) {
        const bytes = [];
        do {
            let byte = length & 0x7F;
            length >>= 7;
            if (length > 0) byte |= 0x80;
            bytes.push(byte);
        } while (length > 0);
        return new Uint8Array(bytes);
    }

    function buildConnectPacket() {
        const protocolName  = encodeString('MQTT');
        const clientIdBytes = encodeString(clientId);

        // Variable header: protocol name, level (4), flags (clean session), keep-alive (60s)
        const variableHeader = new Uint8Array([
            ...protocolName,
            0x04,        // Protocol Level – MQTT 3.1.1
            0x02,        // Connect Flags  – Clean Session
            0x00, 0x3C,  // Keep Alive     – 60 s
        ]);

        const remaining       = variableHeader.length + clientIdBytes.length;
        const remainingLength = encodeRemainingLength(remaining);

        const packet = new Uint8Array(1 + remainingLength.length + remaining);
        let i = 0;
        packet[i++] = 0x10; // CONNECT
        packet.set(remainingLength, i); i += remainingLength.length;
        packet.set(variableHeader,  i); i += variableHeader.length;
        packet.set(clientIdBytes,   i);
        return packet;
    }

    function buildPublishPacket(topic, message) {
        const topicBytes   = encodeString(topic);
        const messageBytes = new TextEncoder().encode(String(message));

        const remaining       = topicBytes.length + messageBytes.length;
        const remainingLength = encodeRemainingLength(remaining);

        const packet = new Uint8Array(1 + remainingLength.length + remaining);
        let i = 0;
        packet[i++] = 0x30; // PUBLISH, QoS 0, no retain
        packet.set(remainingLength, i); i += remainingLength.length;
        packet.set(topicBytes,      i); i += topicBytes.length;
        packet.set(messageBytes,    i);
        return packet;
    }

    function connect(host, port, path) {
        if (connected || connecting) return;

        connecting = true;
        xf.dispatch('mqtt:connecting');

        const url = `ws://${host}:${port}${path}`;
        try {
            ws = new WebSocket(url, ['mqtt']);
            ws.binaryType = 'arraybuffer';

            ws.onopen = () => {
                ws.send(buildConnectPacket());
            };

            ws.onmessage = (event) => {
                const data = new Uint8Array(event.data);
                // CONNACK: byte 0 = 0x20, byte 3 = return code
                if (data.length >= 4 && data[0] === 0x20) {
                    const returnCode = data[3];
                    if (returnCode === 0) {
                        connected  = true;
                        connecting = false;
                        xf.dispatch('mqtt:connected');
                    } else {
                        connected  = false;
                        connecting = false;
                        xf.dispatch('mqtt:error', `CONNACK error code: ${returnCode}`);
                    }
                }
            };

            ws.onclose = () => {
                connected  = false;
                connecting = false;
                xf.dispatch('mqtt:disconnected');
            };

            ws.onerror = () => {
                connected  = false;
                connecting = false;
                xf.dispatch('mqtt:error', `WebSocket error connecting to ${url}`);
            };
        } catch (err) {
            connected  = false;
            connecting = false;
            xf.dispatch('mqtt:error', String(err));
        }
    }

    function disconnect() {
        if (!ws) return;
        try {
            ws.send(new Uint8Array([0xE0, 0x00])); // DISCONNECT packet
        } catch (_) { /* ignore */ }
        ws.close();
        connected  = false;
        connecting = false;
    }

    function publish(topic, message) {
        if (!connected || !ws) return;
        try {
            ws.send(buildPublishPacket(topic, message));
        } catch (err) {
            console.error('mqtt: publish error', err);
        }
    }

    function isConnected() { return connected; }

    return { connect, disconnect, publish, isConnected };
}

// ---------------------------------------------------------------------------
// Persisted configuration
// ---------------------------------------------------------------------------
function MQTTConfig() {
    const hostStorage = LocalStorageItem({
        key: 'mqtt:host',
        fallback: 'localhost',
    });
    const portStorage = LocalStorageItem({
        key: 'mqtt:port',
        fallback: '9001',
    });
    const pathStorage = LocalStorageItem({
        key: 'mqtt:path',
        fallback: '/mqtt',
    });
    const topicPrefixStorage = LocalStorageItem({
        key: 'mqtt:topicPrefix',
        fallback: 'auuki',
    });
    const enabledStorage = LocalStorageItem({
        key: 'mqtt:enabled',
        fallback: 'false',
        parse:  (x) => x === 'true',
        encode: (x) => String(x),
    });

    function restore() {
        return {
            host:        hostStorage.restore(),
            port:        portStorage.restore(),
            path:        pathStorage.restore(),
            topicPrefix: topicPrefixStorage.restore(),
            enabled:     enabledStorage.restore(),
        };
    }

    function save(cfg) {
        if (exists(cfg.host))        hostStorage.set(cfg.host);
        if (exists(cfg.port))        portStorage.set(cfg.port);
        if (exists(cfg.path))        pathStorage.set(cfg.path);
        if (exists(cfg.topicPrefix)) topicPrefixStorage.set(cfg.topicPrefix);
        if (cfg.enabled !== undefined) enabledStorage.set(cfg.enabled);
    }

    return { restore, save };
}

// ---------------------------------------------------------------------------
// Plugin
// ---------------------------------------------------------------------------
function WebSocketMQTT() {
    const client = MQTTClient();
    const config = MQTTConfig();

    let topicPrefix = 'auuki';
    // Default FTP of 200 W matches models.ftp.defaultValue()
    let ftp         = 200;

    function pub(subtopic, value) {
        client.publish(`${topicPrefix}/${subtopic}`, value);
    }

    function onPowerTarget(powerTarget) {
        pub('powerTarget', powerTarget);
        if (ftp > 0) {
            pub('powerTargetPercent', Math.round((powerTarget / ftp) * 100));
        }
    }

    function start() {
        const cfg = config.restore();
        topicPrefix = cfg.topicPrefix;

        if (cfg.enabled) {
            client.connect(cfg.host, cfg.port, cfg.path);
        }

        // Keep ftp in sync
        xf.sub('db:ftp',         (value) => { ftp = value; });

        // Publish live data
        xf.sub('db:power',       (v) => pub('power',     v));
        xf.sub('db:power1s',     (v) => pub('power1s',   v));
        xf.sub('db:power3s',     (v) => pub('power3s',   v));
        xf.sub('db:powerTarget', onPowerTarget);
        xf.sub('db:cadence',     (v) => pub('cadence',   v));
        xf.sub('db:heartRate',   (v) => pub('heartRate', v));
        xf.sub('db:speed',       (v) => pub('speed',     v));

        // UI events from the config form
        xf.sub('ui:mqtt:connect', (cfg) => {
            if (cfg) {
                config.save({ ...cfg, enabled: true });
                topicPrefix = cfg.topicPrefix || topicPrefix;
            }
            client.connect(
                cfg?.host        || config.restore().host,
                cfg?.port        || config.restore().port,
                cfg?.path        || config.restore().path,
            );
        });

        xf.sub('ui:mqtt:disconnect', () => {
            config.save({ enabled: false });
            client.disconnect();
        });

        xf.sub('ui:mqtt:save', (cfg) => {
            if (cfg) {
                config.save(cfg);
                topicPrefix = cfg.topicPrefix || topicPrefix;
            }
        });
    }

    return { start };
}

const websocketMQTT = WebSocketMQTT();

export { websocketMQTT };
