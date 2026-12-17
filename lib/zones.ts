'use strict';

import type { DeviceInfo } from './model';
import { stringUtils } from './utils';

/**
 * Presence zones of sensors such as the Aqara FP400 (external converter of bobtekkk/aqara-fp400-zone-card).
 *
 * Zigbee2MQTT always exposes every zone slot ("native_zone_1" to "native_zone_8" calculated by the sensor and
 * "software_zone_1" to "software_zone_8" calculated by the converter). Only the state tells which of them are in use:
 * "<slot>_config" is "clear" for a free slot, "unmanaged" for a zone with an unknown shape, otherwise JSON with its name.
 */
const ZONE_CONFIG_PROPERTY = /^((?:native|software)_zone_\d+)_config$/;

const ZONE_OCCUPANCY_CAPABILITY = 'alarm_occupancy';
const ZONE_PEOPLE_CAPABILITY = 'measure_people';

export type ZoneConfig = { active: false } | { active: true; name?: string };

/** The zone slots a device has, whether they are in use or not, e.g. "native_zone_1" */
export const findZoneSlots = (exposes: DeviceInfo['store']['exposes']): string[] =>
  exposes.map((e) => ZONE_CONFIG_PROPERTY.exec(e.property)?.[1]).filter((slot): slot is string => !!slot);

export const zoneCapabilities = (slot: string) => ({
  occupancy: `${ZONE_OCCUPANCY_CAPABILITY}.${slot}`,
  people: `${ZONE_PEOPLE_CAPABILITY}.${slot}`,
});

/** The zone slot a capability belongs to, e.g. "alarm_occupancy.native_zone_1" -> "native_zone_1" */
export const findZoneSlot = (capability: string): string | undefined => /\.((?:native|software)_zone_\d+)$/.exec(capability)?.[1];

/** @returns undefined if the value says nothing about the zone, so that it should be left as it is */
export const parseZoneConfig = (value: unknown): ZoneConfig | undefined => {
  if (typeof value !== 'string' || value === '') return undefined;
  if (value === 'clear') return { active: false };
  if (value === 'unmanaged') return { active: true };

  try {
    const name = JSON.parse(value)?.name;
    return { active: true, name: typeof name === 'string' && name.trim() ? name.trim() : undefined };
  } catch {
    return undefined;
  }
};

/** Name for a zone which has none (yet), e.g. "native_zone_1" -> "Zone 1" and "software_zone_1" -> "Software Zone 1" */
export const defaultZoneName = (slot: string): string => stringUtils.toHuman(slot.replace(/^native_/, ''));

type WithCapabilityOptions = { getCapabilityOptions(capability: string): { title?: string } };

/** The name a zone was given on the Homey device, undefined if it has none yet */
export const getZoneName = (device: WithCapabilityOptions, slot: string): string | undefined => {
  try {
    return device.getCapabilityOptions(zoneCapabilities(slot).occupancy)?.title;
  } catch {
    // Homey throws as long as a capability has no options, which is the case right after it was added
    return undefined;
  }
};
