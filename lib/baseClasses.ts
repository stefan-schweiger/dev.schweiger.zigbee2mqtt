/* eslint-disable @typescript-eslint/no-explicit-any */
'use strict';

import { App, Device, Driver } from '@basmilius/homey-common';
import { DeviceInfo } from './model';

export abstract class Zigbee2MqttApp extends App<Zigbee2MqttApp> {
  abstract connect(): Promise<void>;
  abstract getBridgeDevice(deviceId: string): DeviceInfo | undefined;
  abstract getBridgeDevices(): DeviceInfo[];
  abstract setDeviceListener(id: string, callback: (payload: Record<string, any>) => void): Promise<void>;
  abstract setDeviceProperties(id: string, properties: Record<string, any>): Promise<void>;
}

export abstract class Zigbee2MqttDeviceDriver extends Driver<Zigbee2MqttApp> {}

export type UnavailabilityReason = 'initializing' | 'device-offline' | 'device-not-found' | 'bridge-offline' | 'other';

export abstract class Zigbee2MqttDevice extends Device<Zigbee2MqttApp, Zigbee2MqttDeviceDriver> {
  #unavailabilityReason: UnavailabilityReason | undefined;

  get deviceId(): string {
    return this.getSetting('friendly_name') || this.getData().id;
  }
  getData(): DeviceInfo['data'] {
    return super.getData();
  }
  getStore(): DeviceInfo['store'] {
    return super.getStore();
  }
  getSetting(key: keyof DeviceInfo['settings'] | 'availability-handling') {
    return super.getSetting(key);
  }

  async setStore(store: DeviceInfo['store']) {
    for (const [k, v] of Object.entries(store)) {
      await this.setStoreValue(k, v);
    }
  }

  getAvailability(): { state: true } | { state: false; reason?: UnavailabilityReason } {
    if (this.#unavailabilityReason) return { state: false, reason: this.#unavailabilityReason };
    return super.getAvailable() ? { state: true } : { state: false, reason: 'other' };
  }

  async setAvailable(): Promise<void> {
    await super.setAvailable();
    this.#unavailabilityReason = undefined;
  }
  async setUnavailable(reason: UnavailabilityReason, message?: string | null | undefined): Promise<void> {
    await super.setUnavailable(message);
    this.#unavailabilityReason = reason;
  }
}
