'use strict';

import { capabilities, CapabilityGetValueMapper, CapabilitySetValueMapper } from './capabilitiesMap';
import { DeviceClass, deviceClasses } from './deviceClassesMap';

export { DeviceClass } from './deviceClassesMap';

export type Capability = {
  capability: string;
  subCapability?: string;
  property: string;
  unit?: string;
  min?: number;
  max?: number;
  get: CapabilityGetValueMapper;
  set?: CapabilitySetValueMapper;
};

export enum Access {
  Publish = 1 << 0, // 0001
  Set = 1 << 1, // 0010
  Get = 1 << 2, // 0100
}

type Feature = {
  lookup_property: string;
  property: string;
  name?: string;
  endpoint?: string;
  type: 'numeric' | 'binary' | 'enum';
  access: number;
  unit?: string;
  value_min?: number;
  value_max?: number;
  values?: string[];
};

type RawFeature = {
  property?: string;
  type?: string;
  features?: RawFeature[];
  lookup_property?: string;
  parent?: RawFeature;
  [key: string]: unknown;
};

type RawDevice = {
  ieee_address: string;
  friendly_name: string;
  type: string;
  power_source: string;
  model_id?: string;
  manufacturer?: string;
  endpoints: Record<string, unknown>;
  definition?: {
    description?: string;
    vendor?: string;
    model?: string;
    exposes?: RawFeature[];
    options?: { property: string }[];
  };
};

export type DeviceInfo = {
  name: string;
  icon: string;
  data: { id: string };
  store: {
    power: string;
    type: string;
    exposes: Feature[];
    options: { property: string }[];
    endpoints: Record<string, unknown>;
  };
  settings: {
    ieee_address: string;
    friendly_name: string;
    vendor: string;
    model: string;
    description: string;
    device_class: DeviceClass;
    raw_info?: string;
  };
};

const findCapability = (feat: Feature): Capability | undefined => {
  // some capabilities have sub properties like brightness_l1, so we need to extract the sub property
  // and expose them as sub capabilities to show multiple ui elements
  const [_, _property, endpoint, _subProperty] = /^(state|brightness|color_temp|color_mode|color)(?:_([A-z0-9]+))?(?:\.(\w))?$/.exec(
    feat.property,
  ) ?? [null, feat.property];

  const [capability, get, set] = capabilities[feat.lookup_property] ?? [];

  if (capability) {
    const result = {
      capability: `${capability}${endpoint ? `.${endpoint}` : ''}`,
      subCapability: endpoint ?? undefined,
      property: feat.property,
      unit: feat.unit,
      min: feat.value_min,
      max: feat.value_max,
      get,
      set,
    };
    return result;
  }
};

export const findCapabilities = (exposes: Feature[]): Capability[] => {
  // remove undefined entries for unmapped capabilities
  const capabilities = exposes.map((e) => findCapability(e)).filter(Boolean) as Capability[];
  // remove duplicates in case of multiple features for the same capability
  return [...new Map(capabilities.map((item) => [item.capability, item])).values()];
};

export const findDeviceClass = (description: string): DeviceClass =>
  (Object.entries(deviceClasses).find(([_, v]) => v.keywords.some((k) => description.toLowerCase().includes(k)))?.[0] as DeviceClass) ??
  'other';

const findDeviceSubClass = (deviceClass: keyof typeof deviceClasses, description: string) => {
  const subClasses = deviceClasses[deviceClass].subClass ?? {};
  const subClass = Object.entries(subClasses).find(([_, v]) => v.some((k) => description.toLowerCase().includes(k)))?.[0];
  return subClass ? `${deviceClass}_${subClass}` : deviceClass;
};

/**
 * Build up lookup property in the format "type#composite_property.property".
 * for example "illuminance", "light#brightness" or "light#color.hue"
 */
const getLookupProp = (parent: RawFeature | undefined, property: string = ''): string => {
  // eslint-disable-next-line prefer-const
  let [_, baseProperty] = /^(state|brightness|color_temp|color_mode|color)_/.exec(property) ?? [null, property];

  if (parent?.property) {
    baseProperty = `${parent.property}.${baseProperty}`;
  } else if (parent?.type) {
    baseProperty = `${parent.type}#${baseProperty}`;
  }

  return parent?.parent ? getLookupProp(parent.parent, baseProperty) : baseProperty;
};

/**
 * Flatten the nested type/composite features to a list of features with a lookup property and a property name.
 */
const flattenFeatures = (features: RawFeature[], parent?: RawFeature): RawFeature[] => {
  return features.reduce<RawFeature[]>((acc, x) => {
    if (parent) {
      x.parent = parent;
    }

    x.lookup_property = getLookupProp(parent, x.property);
    x.property = x.lookup_property?.split('#').at(-1);
    if (x.features) {
      acc = acc.concat(flattenFeatures(x.features, x));
      delete x.features;
      delete x.lookup_property;
    } else if (x.property) {
      acc = acc.concat(x);
    }
    return acc;
  }, []);
};

/**
 * Properties of devices with multiple endpoints are suffixed with the endpoint, like "occupancy_1" or "illuminance_2".
 * Look those up by their plain name. Only the first endpoint is used, since the others would end up in the same capability.
 */
const resolveEndpointLookups = (exposes: Feature[]): void => {
  const used = new Set(exposes.map((e) => e.lookup_property));

  for (const e of exposes) {
    if (!e.name || !e.endpoint || e.lookup_property !== `${e.name}_${e.endpoint}`) continue;
    if (capabilities[e.lookup_property] || !capabilities[e.name] || used.has(e.name)) continue;

    e.lookup_property = e.name;
    used.add(e.name);
  }
};

type RawGroup = {
  id: number;
  friendly_name: string;
  scenes: { id: number; name: string }[];
  members: { ieee_address: string; endpoint: number }[];
};

export type GroupInfo = {
  name: string;
  icon: string;
  data: { id: string };
  store: {
    group_id: number;
    members: { ieee_address: string; endpoint: number }[];
    scenes: { id: number; name: string }[];
    exposes: Feature[];
    options: { property: string }[];
  };
  settings: {
    friendly_name: string;
    group_id: string;
    members: string;
    device_class: DeviceClass;
  };
};

export const mapBridgeGroup = (group: RawGroup): GroupInfo => {
  return {
    name: group.friendly_name,
    icon: 'group.svg',
    data: { id: String(group.id) },
    store: {
      group_id: group.id,
      members: group.members,
      scenes: group.scenes,
      exposes: [],
      options: [],
    },
    settings: {
      friendly_name: group.friendly_name,
      group_id: String(group.id),
      members: group.members.map((m) => m.ieee_address).join(', '),
      device_class: 'light',
    },
  };
};

/**
 * Map the Zigbee2MQTT device to typed DeviceInfo record
 */
export const mapBridgeDevice = (device: RawDevice): DeviceInfo => {
  const description = device.definition?.description || device.model_id || '';
  const deviceClass = findDeviceClass(description);
  const icon = findDeviceSubClass(deviceClass, description);

  // flatten the structure of exposes to an array
  const exposes: Feature[] = flattenFeatures(device.definition?.exposes ?? []) as Feature[];
  resolveEndpointLookups(exposes);

  // color_mode is not exposed for whatever reason, but it will be supplied if light.color
  if (exposes.some((e) => e.lookup_property.startsWith('light#color.'))) {
    exposes.push({
      property: 'color_mode',
      lookup_property: 'light#color_mode',
      type: 'enum',
      access: Access.Get,
    });
  }

  return {
    name: device.friendly_name,
    icon: `${icon}.svg`,
    data: {
      id: device.ieee_address,
    },
    store: {
      power: device.power_source,
      type: device.type,
      exposes,
      options: device.definition?.options ?? [],
      endpoints: device.endpoints,
    },
    settings: {
      ieee_address: device.ieee_address,
      friendly_name: device.friendly_name,
      description,
      vendor: device.definition?.vendor || device.manufacturer || '',
      model: device.definition?.model || device.model_id || '',
      device_class: deviceClass,
      raw_info: JSON.stringify(device, null, 2),
    },
  };
};
