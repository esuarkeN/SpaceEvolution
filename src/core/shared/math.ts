export interface Vector3Like {
  x: number;
  y: number;
  z: number;
}

export const ZERO_VECTOR: Vector3Like = { x: 0, y: 0, z: 0 };

export function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

export function length(vector: Vector3Like): number {
  return Math.sqrt(
    vector.x * vector.x + vector.y * vector.y + vector.z * vector.z,
  );
}

export function addVectors(a: Vector3Like, b: Vector3Like): Vector3Like {
  return {
    x: a.x + b.x,
    y: a.y + b.y,
    z: a.z + b.z,
  };
}

export function radians(degrees: number): number {
  return (degrees * Math.PI) / 180;
}

export function formatSigned(value: number, digits = 2): string {
  const prefix = value >= 0 ? "+" : "";
  return `${prefix}${value.toFixed(digits)}`;
}
