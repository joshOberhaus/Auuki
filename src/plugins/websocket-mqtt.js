// WebSocket MQTT Plugin
//
// Publishes live training data (power, power target, cadence, heart rate,
// speed, etc.) to an MQTT broker via WebSocket.
//
// Uses the `mqtt` npm library (MQTT.js) for the WebSocket transport.
//
// Topics published (all prefixed by the configured topic prefix, default "auuki"):
//   <prefix>/power              – current power (W)
//   <prefix>/powerTarget        – ERG power target (W)
//   <prefix>/powerTargetPercent – power as % of power target
//   <prefix>/power1s            – 1-second averaged power (W)
//   <prefix>/power3s            – 3-second averaged power (W)
//   <prefix>/cadence            – cadence (rpm)
//   <prefix>/heartRate          – heart rate (bpm)
//   <prefix>/speed              – speed (m/s)

import mqtt from 'mqtt';
import { xf, exists } from '../functions.js';
import { LocalStorageItem } from '../storage/local-storage.js';

// ---------------------------------------------------------------------------
// MQTT-over-WebSocket client backed by MQTT.js
// ---------------------------------------------------------------------------
function MQTTClient() {
    const clientId = 'auuki_' + Math.random().toString(16).slice(2, 10);

    let client = null;

    function connect(host, port, path) {
        if (client && client.connected) return;

        xf.dispatch('mqtt:connecting');

        const url = `${host}:${port}${path}`;

        client = mqtt.connect(url, {
            clientId,
            clean:           true,
            // Disable automatic reconnect so the user explicitly controls
            // the connection via the Settings form.
            reconnectPeriod: 0,
            connectTimeout:  5000,
        });

        client.on('connect', () => {
            xf.dispatch('mqtt:connected');
        });

        client.on('close', () => {
            xf.dispatch('mqtt:disconnected');
        });

        client.on('error', (err) => {
            xf.dispatch('mqtt:error', String(err));
        });
    }

    function disconnect() {
        if (!client) return;
        
        // Force close immediately, don't wait for any pending operations
        try {
            client.end(true, {}, () => {
                // Callback after disconnect
                xf.dispatch('mqtt:disconnected');
            });
        } catch (err) {
            console.error('MQTT disconnect error:', err);
            xf.dispatch('mqtt:disconnected');
        }
        
        client = null;
    }

    function publish(topic, message) {
        if (!client || !client.connected) return;
        client.publish(topic, String(message));
    }

    function isConnected() {
        return !!(client && client.connected);
    }

    return { connect, disconnect, publish, isConnected };
}

// ---------------------------------------------------------------------------
// Persisted configuration
// ---------------------------------------------------------------------------
function MQTTConfig() {
    const hostStorage = LocalStorageItem({
        key: 'mqtt:host',
        fallback: 'wss://localhost',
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
    let power       = 0;
    let powerTarget = 0;

    function pub(subtopic, value) {
        client.publish(`${topicPrefix}/${subtopic}`, value);
    }

    function updatePowerTargetPercent() {
        if (powerTarget > 0) {
            pub('powerTargetPercent', Math.round((power / powerTarget) * 100));
        }
    }

    function onPower(value) {
        power = value;
        pub('power', value);
        updatePowerTargetPercent();
    }

    function onPowerTarget(value) {
        powerTarget = value;
        pub('powerTarget', value);
        updatePowerTargetPercent();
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
        xf.sub('db:power',       onPower);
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
