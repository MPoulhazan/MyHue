/** Plan de la maquette (en mètres, x vers la droite, z vers le bas du plan). Reçu de /api/house. */

export type Seg = [number, number, number, number]; // x1, z1, x2, z2
export type Rect = [number, number, number, number]; // x1, z1, x2, z2

export interface Furniture {
    name?: string;
    rect: Rect;
    h: number;
    kind?: 'fabric' | 'wood' | 'appliance' | 'closet' | 'bed';
}

export interface Floor {
    id: string;
    name: string;
    /** Contour du sol (rectangle) */
    rect: Rect;
    ground?: 'wood' | 'tile';
    walls: Seg[];
    /** Murets (rambarde d'escalier...) */
    rails?: Seg[];
    windows?: Seg[];
    doors?: Seg[];
    rooms?: { name: string; x: number; z: number }[];
    furniture?: Furniture[];
    outside?: { name: string; rect: Rect }[];
    /** up : côté le plus haut (1 = fin du rectangle) ; down : l'escalier descend sous le plancher */
    stairs?: { rect: Rect; axis: 'x' | 'z'; up: 1 | -1; down?: boolean }[];
    sensors?: { name: string; x: number; z: number; h: number }[];
}

export interface Layout {
    floors: Floor[];
}

export interface LampSpot {
    floor: string;
    x: number;
    z: number;
    h: number;
}

export interface HouseData {
    layout: Layout | null;
    lamps: Record<string, LampSpot>;
}
