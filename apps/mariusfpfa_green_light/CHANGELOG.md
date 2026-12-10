# Changelog

## 0.2.0

- **Gong sounds**: a page, opened from the app's screen, that lists what your car's gong request takes (read from the
  car's own interface file) and plays one sound at a time: Play, Next sound, Previous sound, Next type. Every sound
  plays once, only with the car standing and not during Stop all. It shows whether the car took each request and
  what the gong player answered. Not yet tried on a car.
- Listens to the gong player's answers (gongStatusChangeAndConfirmation) where the car has them.

## 0.1.1

Fixes from a code review, still not tried on a car.

- The gong no longer plays twice when the gong player is slow to answer.
- The gong's form (by name or by number) comes from the car's interface file; without one, a single refusal no
  longer switches to numbers for good.
- A speed that stops updating no longer counts: no light shows on an old 0 km/h after driving off.
- The test light is refused during Stop all and while driving, and ends at once if either starts during a test.
- In safe mode the app no longer starts its work from the screen; the screen says it is not running.
- A cut-off status line on the screen is whole again.

## 0.1.0

First version, not yet tried on a car.

- The traffic light ahead on the cluster (over the phone map, top middle, left or right) and on the HUD, at 10 km/h
  or less. GO and BMW's gong when it turns green after red.
- From BMW's traffic-light display or the front camera's light reports; the camera's colour codes learned on the
  car, or a fixed set.
- Its own app next to Maps on cluster, drawing through the installed cluster-render.
- A screen showing what it found, and a test light.
