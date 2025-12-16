export enum MediaType {
  VIDEO = 'VIDEO',
  IMAGE = 'IMAGE',
  AUDIO = 'AUDIO',
  TEXT = 'TEXT',
  SHAPE = 'SHAPE',
  NULL = 'NULL' // For parenting/grouping
}

export enum BlendMode {
  NORMAL = 0,
  MULTIPLY = 1,
  SCREEN = 2,
  OVERLAY = 3,
  DIFFERENCE = 4,
  ADD = 5
}

export interface Keyframe {
  id: string;
  time: number; // Relative to clip start
  value: number;
  easing: 'LINEAR' | 'EASE_IN_OUT' | 'STEP';
}

export interface MediaAsset {
  id: string;
  type: MediaType;
  src: string; // Blob URL
  name: string;
  duration: number;
  thumbnail?: string;
  width?: number;
  height?: number;
}

export interface ColorGrade {
  brightness: number;
  contrast: number;
  saturation: number;
  exposure: number;
  temperature: number;
  tint: number;
}

export interface AudioConfig {
  volume: number;
  pitch: number; // Playback rate
  reverb: number; // 0-1
  pan: number; // -1 to 1
  equalizer: {
    bass: number;
    mid: number;
    treble: number;
  }
}

export interface Transform3D {
  scale: number;
  rotation: number; // Z rotation
  rotationX: number; // 3D Tilt
  rotationY: number; // 3D Pan
  positionX: number;
  positionY: number;
  positionZ: number; // Depth
  opacity: number;
}

export interface Effect {
  id: string;
  type: 'BLUR' | 'CRT' | 'VHS' | 'FILM_GRAIN' | 'GLOW' | 'PIXELATE';
  intensity: number;
}

export interface Clip {
  id: string;
  assetId: string;
  trackId: string;
  startTime: number;
  duration: number;
  offset: number;
  
  // Properties
  blendMode: BlendMode;
  color: ColorGrade;
  transform: Transform3D;
  audio: AudioConfig;
  effects: Effect[];
  
  // Keyframes (Map property name to keyframes)
  keyframes: Record<string, Keyframe[]>;
  
  parentId?: string; // For Null object parenting
  zOrder: number;
}

export interface Track {
  id: string;
  type: 'VIDEO' | 'AUDIO' | 'OVERLAY';
  isMuted: boolean;
  isLocked: boolean;
  name: string;
}

export interface ProjectState {
  id: string;
  name: string;
  currentTime: number;
  duration: number;
  isPlaying: boolean;
  zoom: number;
  canvasSize: { width: number; height: number };
  snappingEnabled: boolean;
  assets: Record<string, MediaAsset>;
  tracks: Track[];
  clips: Clip[];
  selectedClipId: string | null;
}

export const INITIAL_COLOR: ColorGrade = {
  brightness: 0,
  contrast: 1,
  saturation: 1,
  exposure: 0,
  temperature: 0,
  tint: 0
};

export const INITIAL_TRANSFORM: Transform3D = {
  scale: 1,
  rotation: 0,
  rotationX: 0,
  rotationY: 0,
  positionX: 0,
  positionY: 0,
  positionZ: 0,
  opacity: 1
};

export const INITIAL_AUDIO: AudioConfig = {
  volume: 1,
  pitch: 1,
  reverb: 0,
  pan: 0,
  equalizer: { bass: 0, mid: 0, treble: 0 }
};
