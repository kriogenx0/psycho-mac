// World units: one unit is one background pixel across (x). The map plans
// (tools/forge/maps.py) are drawn in the old 3/4 view at 45 degrees, so
// north-south distances and heights on the plan are foreshortened by
// cos(45): both are multiplied by sqrt(2) to get true 3D sizes.
export const SZ = Math.SQRT2;         // plan y -> world z
export const SH = Math.SQRT2;         // plan heights -> world y
export const UNIT = 4.5 * Math.SQRT2; // model units (tools/forge/rig.py) -> world
// People at true scale next to the level's doors and cars (the classic
// sprites are drawn oversized; about 1.8 m against a 2.1 m door here).
export const PERSON_SCALE = 0.62;
export const CHEST = 26;              // height bullets fly at
export const PERSON_R = 10;           // collision radius of a person
