'use strict';

import type { Zigbee2MqttDevice } from '../baseClasses';
import { defaultZoneName, findZoneSlot, getZoneName } from '../zones';

/** Lists the zones which are currently in use on the device */
export const findZones = (device: Zigbee2MqttDevice, query: string) =>
  device
    .getCapabilities()
    .filter((c) => c.startsWith('alarm_occupancy.'))
    .map((c) => findZoneSlot(c))
    .filter((slot): slot is string => !!slot)
    .map((slot) => ({
      name: getZoneName(device, slot) ?? defaultZoneName(slot),
      description: slot.startsWith('software_') ? 'Software zone' : 'Sensor zone',
      value: slot,
    }))
    .filter((zone) => zone.name.toLowerCase().includes(query.toLowerCase()));
