'use strict';

import { FlowTriggerEntity, trigger } from '@basmilius/homey-common';
import type { Zigbee2MqttApp } from '../../baseClasses';

type Args = { state: string };
type State = { state: string };

@trigger('bridge_state')
export class BridgeStateTrigger extends FlowTriggerEntity<Zigbee2MqttApp, Args, State> {
  async onRun(args: Args, state: State): Promise<boolean> {
    return args.state === state.state;
  }
}
