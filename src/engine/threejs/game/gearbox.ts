/**
 * The car's six-speed gearbox, shared by the physics (which drives through it) and the engine's sound (which follows it): the
 * speed in km/h at which each gear takes over from the one below, and how long a change up leaves the engine disconnected
 * from the wheels, in seconds. While it changes up, the engine does not drive the car at all.
 */
export const GEAR_STARTS_KMH = [0, 100, 230, 380, 560, 770];
export const SHIFT_SECONDS = 0.5;
/** The first change, from first gear to second, is quicker: a car pulling away is not held back as long. */
export const FIRST_SHIFT_SECONDS = 0.3;
