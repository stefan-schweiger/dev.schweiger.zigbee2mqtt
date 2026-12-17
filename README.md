# Zigbee2MQTT for Homey

A [Homey](https://homey.app/) app that integrates [Zigbee2MQTT](https://www.zigbee2mqtt.io/) devices into your Homey smart home. Connect to your existing Zigbee2MQTT setup via MQTT and control all your Zigbee devices directly from Homey — including flows, automations, and the Homey dashboard.

## Features

- **Automatic device discovery** — Devices managed by Zigbee2MQTT are automatically discovered during pairing
- **Dynamic capability mapping** — Device capabilities (on/off, dimming, color, sensors, etc.) are derived from the Zigbee2MQTT device definition at runtime
- **Bidirectional state sync** — Device states are kept in sync between Homey and Zigbee2MQTT in real time via MQTT
- **Multi-endpoint support** — Devices with multiple endpoints (e.g. multi-gang switches) are fully supported with per-endpoint flow cards
- **Flow cards** — Triggers, actions, and conditions for bridge state, button actions, endpoint control, light effects, and more
- **Smart device classification** — Devices are automatically assigned the correct Homey device class and icon based on their Zigbee2MQTT description
- **Availability tracking** — Devices reflect online/offline state from both the Zigbee2MQTT bridge and individual device availability
- **Repair without re-pairing** — Every device includes a repair button to re-initialize without needing to remove and re-add it

## Requirements

- **Homey** (local installation, firmware >= 5.0.0)
- **Zigbee2MQTT** instance running and connected to an MQTT broker
- **MQTT broker** accessible from your Homey (e.g. Mosquitto)

## Installation

1. Install the app on your Homey
2. Open the app settings in the Homey app
3. Enter your MQTT broker connection details:
   - **Server** — MQTT broker URL (e.g. `mqtt://192.168.0.100:1883`)
   - **Topic** — Zigbee2MQTT base topic (default: `zigbee2mqtt`)
   - **Username / Password** — Broker credentials (if required)
4. Save — the app will connect to the broker
5. Go to **Devices > Add Device > Zigbee2MQTT** to pair your Zigbee2MQTT devices

## Supported Devices

This app uses a single universal driver that supports any device exposed by Zigbee2MQTT. Device capabilities are mapped dynamically based on the device's `exposes` definition. Supported capability types include:

| Category               | Capabilities                                                                                                                                  |
| ---------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| **Lights**             | On/off, brightness, color temperature, color (hue/saturation), light mode, effects, transition duration                                       |
| **Switches & Sockets** | On/off (single and multi-endpoint)                                                                                                            |
| **Window Coverings**   | Open/close/stop, position, tilt                                                                                                               |
| **Locks**              | Lock/unlock, lock state                                                                                                                       |
| **Climate**            | Target temperature, local/device temperature                                                                                                  |
| **Sensors**            | Temperature, humidity, pressure, CO/CO2, illuminance, luminance, battery, power, voltage, current, energy, water flow, distance, people count |
| **Alarms**             | Contact, motion, presence, occupancy, vibration, tamper, smoke, CO, water leak, rain, battery low                                             |
| **Buttons**            | Action triggers (button press events)                                                                                                         |

Device classes are automatically detected from the Zigbee2MQTT device description (lights, sensors, sockets, window coverings, locks, buttons, thermostats) and can be manually overridden in the device settings.

### Presence zones (Aqara FP400)

The zones of the FP400 show up as separate occupancy and people count capabilities. They are added, renamed and removed automatically when the zones are changed in Zigbee2MQTT. This requires:

- the external converter of [aqara-fp400-zone-card](https://github.com/bobtekkk/aqara-fp400-zone-card), which is also used to draw the zones
- the `native_zones` option of the device in Zigbee2MQTT for zones which are calculated by the sensor (software zones work without it)

Flows refer to a zone by its number, so renaming a zone does not break them, but deleting it removes its capabilities.

## Flow Cards

### Triggers

| Card                                | Scope  | Description                                                                 |
| ----------------------------------- | ------ | --------------------------------------------------------------------------- |
| **Bridge state changed**            | App    | Fires when the Zigbee2MQTT bridge goes online or offline                    |
| **Action was triggered**            | Device | Fires when a button/switch action occurs (e.g. single press, double press)  |
| **Endpoint was turned on or off**   | Device | Fires when a specific endpoint changes state (for multi-endpoint devices)   |
| **A zone became occupied or empty** | Device | Fires when someone enters an empty presence zone or the last person left it |

### Conditions

| Card                         | Scope  | Description                                  |
| ---------------------------- | ------ | -------------------------------------------- |
| **A zone is occupied/empty** | Device | Checks whether someone is in a presence zone |

### Actions

| Card                        | Scope  | Description                                                          |
| --------------------------- | ------ | -------------------------------------------------------------------- |
| **Trigger effect**          | Device | Triggers a light effect on the device (e.g. blink, breathe)          |
| **Turn endpoint on or off** | Device | Controls a specific endpoint on multi-endpoint devices               |
| **Dim endpoint**            | Device | Sets the brightness of a specific endpoint on multi-endpoint devices |

## Device Settings

Each paired device exposes the following settings:

**Information (read-only):**

- Friendly name, IEEE address, vendor, model, description, raw Zigbee2MQTT info

**Configuration:**

- **Device class** — Override the auto-detected Homey device class
- **Availability handling** — Controls what happens when a device goes offline:
  - _Default_ — Mark the device as unavailable in Homey
  - _Ignore_ — Do nothing (device stays available)
  - _Power off_ — Set the device's on/off state to off

## Development

### Prerequisites

- Node.js 22+
- [Homey CLI](https://apps.developer.homey.app/the-basics/getting-started/homey-cli)

### Setup

```bash
npm install
```

### Build

```bash
npm run build
```

Compiles TypeScript to the `.homeybuild/` directory.

### Lint

```bash
npm run lint
```

### Run on Homey

```bash
homey app run
```

### Project Structure

```
.
├── app.ts                        # Main app: MQTT connection, message routing, event emitting
├── api.ts                        # HTTP API endpoint (POST /connect)
├── drivers/device/
│   ├── driver.ts                 # Universal driver: pairing, bridge/device state monitoring
│   └── device.ts                 # Device class: capability mapping, MQTT listener, color handling
├── lib/
│   ├── baseClasses.ts            # Abstract base classes (App, Driver, Device)
│   ├── model.ts                  # DeviceInfo type, feature flattening, capability/class detection
│   ├── capabilitiesMap.ts        # Zigbee2MQTT property -> Homey capability translation table
│   ├── deviceClassesMap.ts       # Device description -> Homey device class mapping
│   ├── zones.ts                  # Presence zones of sensors like the Aqara FP400
│   ├── color.ts                  # Color space conversions (RGB, XY, HSV)
│   ├── flow/                     # Flow card entity classes (triggers, conditions + actions)
│   └── utils/                    # Object flatten/unflatten, range mapping, string formatting
├── settings/index.html           # App settings page (MQTT connection config)
├── .homeycompose/                # Homey compose source files (merged into app.json)
└── locales/en.json               # English translations
```
