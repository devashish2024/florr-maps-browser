export const toMapName = id => id.split("/").map(p => p.replaceAll("_", " ")).join(" / ");
