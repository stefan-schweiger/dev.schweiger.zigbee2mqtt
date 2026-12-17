'use strict';

import { FlowDeviceTriggerEntity, trigger } from '@basmilius/homey-common';
import type { Zigbee2MqttApp, Zigbee2MqttDevice } from '../../baseClasses';
import { findZones } from '../zoneAutocomplete';

type Args = { zone: { value: string }; state: 'occupied' | 'empty' };
type State = { zone: string; occupied: boolean };

@trigger('zone.occupancy')
export class ZoneOccupancyDeviceTrigger extends FlowDeviceTriggerEntity<Zigbee2MqttApp, Zigbee2MqttDevice, Args, State> {
  async onInit(): Promise<void> {
    await super.onInit();

    this.card.registerArgumentAutocompleteListener('zone', async (query, args) => findZones(args.device as Zigbee2MqttDevice, query));
  }

  async onRun(args: Args, state: State): Promise<boolean> {
    return args.zone.value === state.zone && (args.state === 'occupied') === state.occupied;
  }
}
