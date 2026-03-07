'use strict';

import { Zigbee2MqttGroup, Zigbee2MqttGroupDriver } from '../../lib';

class GroupDriver extends Zigbee2MqttGroupDriver {
  async onInit() {
    this.homey.app.on('bridge-state-changed', (state) => {
      switch (state) {
        case 'online':
          this.getDevices().forEach((d) => d.setAvailable());
          break;
        case 'offline':
          this.getDevices().forEach((d) => (d as Zigbee2MqttGroup).setUnavailable('bridge-offline', 'Bridge is offline'));
          break;
      }
    });

    this.homey.app.on('groups-changed', () => {
      for (const device of this.getDevices() as Zigbee2MqttGroup[]) {
        const groupId = device.getData().id;
        const bridgeGroup = this.app.getBridgeGroup(groupId);
        if (bridgeGroup) {
          const availability = device.getAvailability();
          if (!availability.state && availability.reason === 'group-not-found') {
            device.setAvailable();
          }

          // Detect rename
          const storedName = device.getSetting('friendly_name');
          if (storedName && storedName !== bridgeGroup.settings.friendly_name) {
            device.onBridgeRenamed(storedName).catch((e: unknown) => device.error('Rename handling failed', e));
          }
        } else {
          device.setUnavailable('group-not-found', 'Group removed');
        }
      }
    });

    this.log('GroupDriver has been initialized');
  }

  async onPairListDevices() {
    const existingGroupIds = this.getDevices().map((d) => d.getData().id);
    return [...this.app.getBridgeGroups().filter((g) => !existingGroupIds.includes(g.data.id))];
  }
}

module.exports = GroupDriver;
