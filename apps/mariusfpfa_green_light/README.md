# Green Light

The traffic light ahead on the instrument cluster and the head-up display while you wait at it, and **GO** with
BMW's gong when it turns green after red. It runs as its own app, `mariusfpfa_green_light`, next to Robert
Nisipeanu's **Maps on cluster**. It draws through the `cluster-render` that app installed and doesn't change
anything of Robert's, so his apps keep their updates from his source.

For iDrive 7 (MGU). Not yet tried on a car.

## What it does

- Shows the light only while the car is at **10 km/h or less**: red, red and yellow, yellow or green.
- A green within 2 minutes of a red shows **GO** for 4 s and plays BMW's gong. At most one GO every 10 s.
- The light goes once you've driven on above 10 km/h for 10 s, 5 s after the camera stops reporting it,
  or 2 minutes after BMW's display last showed it.
- On the cluster it's a small traffic light at the top of the middle (the phone map's area), over the map. On the HUD
  it sits in the middle, a bit above centre.

## Where the light comes from

Either of two front-camera sources is enough:

- **BMW's own traffic-light display** (`TrafficSignDisplayControl.displayForesight`), on cars and in countries where
  BMW shows traffic lights.
- **The camera's own light reports** (`TrafficLightRecognitionFrontCameraLegacy`). The light ahead is the one nearest
  the car's line (a plain light before an arrow). A colour counts once it's reported again after 0.3 s, and only
  after the car has driven since start (a parked camera reports lights that aren't there).

The camera's colour codes aren't documented and differ between cars. Settings > **Camera colour codes**:

- **Learn on this car** (default): when you drive off after standing at a red light for 4 s or more, the code
  then is learned as green and the code while you stood as red. A code is taken after it wins twice. Until then, a code
  that could be wrong isn't shown. The learned codes are kept in the app's data.
- **Green 3**, or **Green 2, red 0 (G12)**: a fixed set.

## Settings

| Setting | Default |
|---|---|
| On the instrument cluster | on |
| Place on the cluster | Top middle (or Top left, Top right) |
| On the head-up display | on |
| Gong when it turns green | on |
| Camera colour codes | Learn on this car |

The app's screen shows what it found: the camera, BMW's display, the codes learned and seen, the speed, and what the
renderer did with the light. **Show a test light** shows red, then green with GO and the gong, with the car parked,
so you can check where it shows.

## Install

You need Robert's Store with **Maps on cluster** installed (that installs `cluster-render` 0.9.2 or newer, which
this app requires).

1. Make the Store able to read this repository. It's private, so in the Store go to Settings > **Accounts** and
   use **Sign in with GitHub** (with the [mgu-store GitHub App](https://github.com/apps/mgu-store) installed on
   this repository) or **Add token** (a fine-grained token with **Contents: Read-only** on this repository).
2. Settings > **Add source**: `mariusfpfa/bmw`, and pick the **branch** the app is on (`main` once it's merged).
   Not Releases: this repository has none for the app.
3. Install **Green Light**. The Store builds it on the head unit and installs the kit's GPU renderer
   (`idrive7-renderd`, from the Store's default idrive7-apps source) if it's missing.
4. Restart the head unit once, so the app starts in the background by itself. Then open it and press
   **Show a test light**.

To remove it, remove **Green Light** in the Store. Nothing of Robert's is touched.

## Not tried yet

This app hasn't run on a car. What's most likely to need a change after the first drive:

- **Where the light sits** on the cluster and the HUD (Settings > Place on the cluster; the HUD position is fixed for
  now).
- **The gong**: it's requested with the enum names BMW's audio interface takes, and with the numbers if the names are
  refused. The app's log says which one worked.
- **The cluster light shows over the phone map.** While BMW's own content holds the map area, the light waits rather
  than taking it over.
- **No map check.** TheoneLT83's version also checks a downloaded map for a traffic light ahead. This one doesn't,
  so a lamp the camera takes for a red light can show while you're stopped.

## Credits and licence

GPL-3.0-or-later, as the rest of this repository.

- `green_light.js` is adapted from [TheoneLT83/Cluster-apps](https://github.com/TheoneLT83/Cluster-apps)
  (Cluster functions 0.9.154, GPL-3.0-or-later). That file credits alexp50's Green Light Alert (bmw-apps, MIT) for the
  gong and Raslin777's Road Sight for the G12's codes.
- The gong request by enum name follows alexp50's Cluster Light Keeper
  ([alexp50/bmw-apps](https://github.com/alexp50/bmw-apps), MIT).
- `cluster_render_client.js` is Robert Nisipeanu's cluster-render client
  ([robertnisipeanu/idrive-apps](https://github.com/robertnisipeanu/idrive-apps), MPL-2.0). The app uses the copy
  the installed cluster-render carries, and this one only if that copy is missing.
- The app kit in [`kit/`](../../kit) is cauliflowermossgrape's
  [idrive7-apps](https://github.com/cauliflowermossgrape/idrive7-apps) (MIT).

## Tests

```sh
node tests/green_light/test.js         # the engine, the overlay (with a stand-in cluster-render), the service, the screen
node tests/green_light/make_icon.js    # draws icon.png again
```
