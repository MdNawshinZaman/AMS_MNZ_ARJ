export type FlagCode =
  | 'LOOK_AWAY'
  | 'MULTIPLE_PEOPLE'
  | 'PHONE'
  | 'OTHER_DEVICE'
  | 'BOOK'
  | 'TAB_SWITCH'
  | 'FULLSCREEN_EXIT'
  | 'CAMERA_OFF'
  | 'LEFT_EXAM'
  | 'PROCTORING_OFFLINE';

/** What the camera checks saw in one frame. */
export interface FrameMeasurement {
  cameraOk: boolean;
  faces: number;
  yawDeg: number | null;
  pitchDeg: number | null;
  /** Horizontal eye direction about -1..1 (0 = straight); null or missing when not measured. */
  eyeSide?: number | null;
  objects: { label: string; score: number }[];
}

export interface FlagHit {
  code: FlagCode;
  detail: Record<string, unknown>;
}
