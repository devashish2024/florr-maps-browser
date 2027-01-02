const MAP_ORDER = [
  "Garden", "Desert", "Ocean", "Shipwreck", "Jungle", "Greenhouse", "Ant Hell", "Sewers", "Hel",
  "Factory", "Training Grounds", "Crystal Room", "Worm", "Ant Hole",
  "Rift: Garden", "Rift: Ant Hell", "Rift: Factory", "Rift: Hel",
  "Rift: Ocean", "Rift: Sewers", "Rift: Victory", "Rift: Pyramid", "Pyramid"
];
const MAP_ORDER_INDEX = new Map(MAP_ORDER.map((name, i) => [name, i]));

const toMapName = (id) => {
  const normalize = (name) => name.replace(/\bAnt Hole(\d+)\b/g, "Termite Mound $1");

  const toTitle = (value) =>
    value.replace(/[_-]+/g, " ").split(" ").filter(Boolean)
      .map((w) => w[0].toUpperCase() + w.slice(1)).join(" ");

  if (id === "br/main") return "Rift: Garden";
  if (id.startsWith("br/")) return `Rift: ${normalize(toTitle(id.slice(3)))}`;
  return normalize(toTitle(id));
};

const RIFT_ORDER_START = MAP_ORDER.findIndex((n) => n.startsWith("Rift:"));

const getOrderKey = (name) => {
  if (name.startsWith("Ant Hole ")) {
    const base = MAP_ORDER_INDEX.get("Ant Hole") ?? 1000;
    const num = Number(name.slice("Ant Hole ".length)) || 0;
    return base * 100 + num;
  }
  if (name === "Pyramid") return 9000 * 100;
  const known = MAP_ORDER_INDEX.get(name);
  if (known !== undefined) return known * 100;
  // Unknown Rift maps sort near the other Rift maps
  if (name.startsWith("Rift: ") && RIFT_ORDER_START >= 0) return (RIFT_ORDER_START + MAP_ORDER.length) * 100;
  return 8000 * 100;
};

const compareMeta = (a, b) => {
  const ar = getOrderKey(a.name);
  const br = getOrderKey(b.name);
  if (ar !== br) return ar - br;
  return a.name.localeCompare(b.name);
};


export { toMapName, compareMeta };
