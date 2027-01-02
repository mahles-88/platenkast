/** Waarop je platen tot stapels kunt maken: naam en hoe je hem bij een plaat vindt. */
export const GROUPS = {
  genre: ["Genre", (i) => i.genres[0]],
  style: ["Stijl", (i) => i.styles[0]],
  artist: ["Artiest", (i) => i.artist],
  label: ["Label", (i) => i.label],
  decade: ["Decennium", (i) => i.year && `Jaren ${Math.floor(i.year / 10) * 10}`],
};

export const NOWHERE = "Nog geen vak";

/** "Exemplaar 2 van 2" als je deze persing vaker hebt, anders niets. */
export function copyOf(item, collection) {
  const copies = collection.filter((i) => i.release_id === item.release_id).sort((a, b) => a.added_at - b.added_at || (a.id < b.id ? -1 : 1));
  return copies.length > 1 ? `exemplaar ${copies.findIndex((i) => i.id === item.id) + 1} van ${copies.length}` : "";
}
