/** All proctoring thresholds in one place, so they can be tuned during testing. */
export const CONFIG = {
  /** Looking away (no face, turned sideways, or up) must last this long to flag. */
  LOOK_AWAY_MS: 1000,
  /** Head turned left or right more than this (degrees) counts as looking away. */
  YAW_LIMIT_DEG: 10,
  PITCH_UP_LIMIT_DEG: 20,
  /** Eye tracking: eyes turned sideways more than this (0..1 scale) counts as looking away. */
  GAZE_CHECK_ENABLED: true,
  EYE_SIDE_LIMIT: 0.8,
  /**
   * MediaPipe's face frame has Y up and Z toward the camera, so positive pitch
   * means the head tips down; looking up is negative pitch.
   */
  PITCH_UP_SIGN: -1,
  /** Head tipped down more than this counts as looking down (at paper). */
  LOOK_DOWN_DEG: 10,
  /** Leaving the tab often also leaves full screen: within this window it is one flag. */
  LEAVE_MERGE_MS: 3000,
  MULTIPLE_PEOPLE_MS: 2000,
  /** Phone detection was unreliable in testing (2026-11-25), so it is off for now. */
  PHONE_CHECK_ENABLED: false,
  PHONE_MS: 2000,
  PHONE_SCORE: 0.5,
  OTHER_DEVICE_MS: 2000,
  OTHER_DEVICE_SCORE: 0.5,
  BOOK_MS: 2000,
  BOOK_SCORE: 0.6,
  CAMERA_OFF_MS: 2000,
  /** After a rule fires it cannot fire again for this long. */
  COOLDOWN_MS: 10000,
  DETECT_INTERVAL_MS: 250,
  /** The session is reported when counted flags go above this number. */
  REPORT_AFTER_FLAGS: 3,
  /** Once the camera was covered or disconnected, reported above this number instead (same as the server). */
  REPORT_AFTER_FLAGS_CAMERA_COVERED: 1,
  RETRY_MS: 5000,
  SNAPSHOT_WIDTH: 640,
} as const;

export type Config = {
  -readonly [K in keyof typeof CONFIG]: (typeof CONFIG)[K] extends number
    ? number
    : (typeof CONFIG)[K] extends boolean
      ? boolean
      : (typeof CONFIG)[K];
};
