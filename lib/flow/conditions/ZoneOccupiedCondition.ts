'use strict';

import { FlowConditionEntity, condition } from '@basmilius/homey-common';
import type { Zigbee2MqttApp, Zigbee2MqttDevice } from '../../baseClasses';
import { zoneCapabilities } from '../../zones';
import { findZones } from '../zoneAutocomplete';

type Args = { device: Zigbee2MqttDevice; zone: { name: string; value: string } };

@condition('zone.occupied')
export class ZoneOccupiedCondition extends FlowConditionEntity<Zigbee2MqttApp, Args> {
  async onInit(): Promise<void> {
    await super.onInit();

    this.card.registerArgumentAutocompleteListener('zone', async (query, args) => findZones(args.device as Zigbee2MqttDevice, query));
  }

  async onRun(args: Args): Promise<boolean> {
    const { occupancy } = zoneCapabilities(args.zone.value);

    // Fail instead of answering "empty", otherwise a flow would silently act on a zone which was deleted
    if (!args.device.hasCapability(occupancy)) {
      throw new Error(`Zone "${args.zone.name}" does not exist anymore`);
    }

    return args.device.getCapabilityValue(occupancy) === true;
  }
}
