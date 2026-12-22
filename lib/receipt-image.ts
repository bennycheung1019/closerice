// Decoding through <img> uses the browser's EXIF orientation handling, including Safari.
export async function receiptImage(file: File): Promise<Blob> {
  if (!file.size || file.size > 8 * 1024 * 1024) throw new Error("請選擇 8 MB 以下的收據圖片，或手動填寫。");
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const scale = Math.min(1, 2600 / Math.max(img.naturalWidth, img.naturalHeight));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
    const context = canvas.getContext("2d");
    if (!context) throw new Error();
    context.fillStyle = "white";
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(img, 0, 0, canvas.width, canvas.height);
    const jpeg = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, "image/jpeg", .9));
    if (!jpeg || jpeg.size > 8 * 1024 * 1024) throw new Error();
    return jpeg;
  } catch {
    throw new Error("讀不到這張圖片。請改用 JPG、PNG 截圖，或手動填寫。");
  } finally { URL.revokeObjectURL(url); }
}
