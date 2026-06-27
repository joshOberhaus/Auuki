// WebSocket MQTT Configuration View
//
// Custom HTML element that renders the MQTT broker connection form
// and reacts to connection state events.

import { xf } from '../functions.js';

class WebSocketMQTTConfig extends HTMLElement {
    constructor() {
        super();
        this._status = 'disconnected';
    }

    connectedCallback() {
        const self = this;
        this.abortController = new AbortController();
        this.signal = { signal: self.abortController.signal };

        this.$host        = this.querySelector('#mqtt-host');
        this.$port        = this.querySelector('#mqtt-port');
        this.$path        = this.querySelector('#mqtt-path');
        this.$topicPrefix = this.querySelector('#mqtt-topic-prefix');
        this.$connectBtn  = this.querySelector('#mqtt-connect-btn');
        this.$disconnectBtn = this.querySelector('#mqtt-disconnect-btn');
        this.$saveBtn     = this.querySelector('#mqtt-save-btn');
        this.$status      = this.querySelector('.mqtt-status');

        this.$connectBtn.addEventListener(
            'pointerup', this.onConnect.bind(this), this.signal);
        this.$disconnectBtn.addEventListener(
            'pointerup', this.onDisconnect.bind(this), this.signal);
        this.$saveBtn.addEventListener(
            'pointerup', this.onSave.bind(this), this.signal);

        xf.sub('mqtt:connected',    this.onConnected.bind(this),    this.signal);
        xf.sub('mqtt:disconnected', this.onDisconnected.bind(this), this.signal);
        xf.sub('mqtt:connecting',   this.onConnecting.bind(this),   this.signal);
        xf.sub('mqtt:error',        this.onError.bind(this),        this.signal);

        this.restoreInputs();
    }

    disconnectedCallback() {
        this.abortController.abort();
    }

    restoreInputs() {
        if (this.$host)        this.$host.value        = localStorage.getItem('mqtt:host')        || 'localhost';
        if (this.$port)        this.$port.value        = localStorage.getItem('mqtt:port')        || '9001';
        if (this.$path)        this.$path.value        = localStorage.getItem('mqtt:path')        || '/mqtt';
        if (this.$topicPrefix) this.$topicPrefix.value = localStorage.getItem('mqtt:topicPrefix') || 'auuki';
    }

    getFormConfig() {
        return {
            host:        this.$host        ? this.$host.value        : 'localhost',
            port:        this.$port        ? this.$port.value        : '9001',
            path:        this.$path        ? this.$path.value        : '/mqtt',
            topicPrefix: this.$topicPrefix ? this.$topicPrefix.value : 'auuki',
        };
    }

    onConnect() {
        xf.dispatch('ui:mqtt:connect', this.getFormConfig());
    }

    onDisconnect() {
        xf.dispatch('ui:mqtt:disconnect');
    }

    onSave() {
        xf.dispatch('ui:mqtt:save', this.getFormConfig());
    }

    onConnected() {
        this._status = 'connected';
        this.render();
    }
    onDisconnected() {
        this._status = 'disconnected';
        this.render();
    }
    onConnecting() {
        this._status = 'connecting';
        this.render();
    }
    onError() {
        this._status = 'error';
        this.render();
    }

    render() {
        if (this.$status) {
            this.$status.className   = `mqtt-status ${this._status}`;
            this.$status.textContent = this._status;
        }
        
        // Update button states based on connection status
        if (this.$connectBtn && this.$disconnectBtn) {
            if (this._status === 'connected') {
                this.$connectBtn.disabled = true;
                this.$connectBtn.style.opacity = '0.5';
                this.$connectBtn.style.cursor = 'not-allowed';
                this.$disconnectBtn.disabled = false;
                this.$disconnectBtn.style.opacity = '1';
                this.$disconnectBtn.style.cursor = 'pointer';
            } else if (this._status === 'connecting') {
                this.$connectBtn.disabled = true;
                this.$connectBtn.style.opacity = '0.5';
                this.$connectBtn.style.cursor = 'not-allowed';
                this.$disconnectBtn.disabled = false;
                this.$disconnectBtn.style.opacity = '1';
                this.$disconnectBtn.style.cursor = 'pointer';
            } else {
                // disconnected or error
                this.$connectBtn.disabled = false;
                this.$connectBtn.style.opacity = '1';
                this.$connectBtn.style.cursor = 'pointer';
                this.$disconnectBtn.disabled = true;
                this.$disconnectBtn.style.opacity = '0.5';
                this.$disconnectBtn.style.cursor = 'not-allowed';
            }
        }
    }
}

customElements.define('websocket-mqtt-config', WebSocketMQTTConfig);

export { WebSocketMQTTConfig };
