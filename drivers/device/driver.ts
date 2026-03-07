'use strict';

import { Zigbee2MqttDevice, Zigbee2MqttDeviceDriver } from '../../lib';

class DeviceDriver extends Zigbee2MqttDeviceDriver {
  /** onInit is called when the driver is initialized.*/
  async onInit() {
    // change the device availability depending on the bridge state
    this.homey.app.on('bridge-state-changed', (state) => {
      switch (state) {
        case 'online':
          this.getDevices().forEach((d) => d.setAvailable());
          break;
        case 'offline':
          this.getDevices().forEach((d) => (d as Zigbee2MqttDevice).setUnavailable('bridge-offline', 'Bridge is offline'));
          break;
      }
    });

    // when the devices change set device which have been removed to unavailable (or reverse if they have been found again)
    this.homey.app.on('devices-changed', () => {
      for (const device of this.getDevices() as Zigbee2MqttDevice[]) {
        const bridgeDevice = this.app.getBridgeDevice(device.getData().id);
        if (bridgeDevice) {
          const availability = device.getAvailability();
          if (!availability.state && availability.reason === 'device-not-found') {
            device.setAvailable();
          }

          // Detect rename: compare stored friendly_name with bridge data
          const storedName = device.getSetting('friendly_name');
          if (storedName && storedName !== bridgeDevice.settings.friendly_name) {
            device.onBridgeRenamed(storedName).catch((e: unknown) => device.error('Rename handling failed', e));
          }
        } else {
          device.setUnavailable('device-not-found', 'Device removed or disabled');
        }
      }
    });

    this.log('DeviceDriver has been initialized');
  }

  /**
   * onPairListDevices is called when a user is adding a device and the 'list_devices' view is called.
   * This should return an array with the data of devices that are available for pairing.
   */
  async onPairListDevices() {
    const existingDeviceIds = this.getDevices().map((d) => d.getData().id);
    return [...this.app.getBridgeDevices().filter((d) => !existingDeviceIds.includes(d.data.id))];
  }
}

module.exports = DeviceDriver;
