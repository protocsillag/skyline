# Skyline After Rain

A 3D driving game for the browser. You drive a silver Skyline R34 with blue stripes through an invented night city with a Tokyo mood: wet neon streets, traffic, pedestrians and an elevated loop road. It is inspired by the open city racing of Midtown Madness and plays on a laptop or a phone.

At the end of the central avenue a bridge crosses the bay to a wooded hill: a tight hairpin road up one side, a fast one down the other, a lookout at the top and an open circle for drifting at the bottom.

## Run it

There is nothing to build or install, but the page has to come from a web server because it uses JavaScript modules. From this folder:

```sh
python3 -m http.server 8000
```

Then open <http://localhost:8000>. You need an internet connection, since three.js and the fonts load from public CDNs.

## Modes

- **Free drive**: go anywhere.
- **Three races** against rivals. Clear every light pillar, in any order.
- **Night courier**: deliver against the clock.

## Controls

| Key | Action |
| --- | --- |
| W A S D or arrows | Drive |
| Space | Handbrake, for drifting |
| E / Q | Shift up / down (manual gearbox) |
| C | Change camera |
| B | Look back |
| R | Put the car back on the road |
| H | Horn |
| M | Radio |
| T / Y | Time of day / rain |
| P or Esc | Pause |

On a phone, use the on-screen steering pad and pedals.

## Damage

Panels dent, glass cracks, and bumpers, bonnet, doors, wing and boot lid come loose and fall off. The car smokes when its health is low, and a totalled car is replaced with a fresh one. You can turn damage off in the menu.

## Picture quality

The menu has Low, Medium, High and Ultra. Reload the page after changing it.

## Files

| File | What it does |
| --- | --- |
| `index.html`, `style.css` | Page, menu and on-screen display |
| `js/main.js` | Game loop, modes, cameras, input and rendering |
| `js/vehicle.js` | Car physics |
| `js/damage.js` | Dents, loose panels and falling parts |
| `js/carbody.js` | Shapes and paint of the Skyline and the traffic cars |
| `js/city.js`, `js/textures.js` | The city and its surfaces |
| `js/hill.js` | The bridge, the hill and its roads |
| `js/traffic.js` | Traffic, rivals, pedestrians and street objects |
| `js/audio.js` | Synthesised sound |
| `js/util.js` | Shared helpers and shaders |

This is a personal fan project and is not connected to Nissan.
