export async function loadFleetDocumentImage(source: string | HTMLImageElement): Promise<HTMLImageElement> {
  if (typeof source !== "string") return source;
  const image = new Image();
  image.decoding = "async";
  image.src = source;
  await image.decode();
  return image;
}
