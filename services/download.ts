const PIECE_SIZE = 3 * 1024 * 1024;

const toBase64 = (blob: Blob): Promise<string> =>
  new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve((reader.result as string).split(',')[1] ?? ''); // what follows "data:...;base64,"
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });

// The page inside the Android app cannot download anything, so the app writes the file. It gets the file in pieces,
// because a logbook with photos is too large for one text.
const saveInAndroidApp = async (bridge: any, blob: Blob, name: string): Promise<void> => {
  if (!bridge.saveFile) throw new Error('This version of the Android app cannot save files. Install the newest one.');
  const id = crypto.randomUUID();
  for (let start = 0; start < blob.size; start += PIECE_SIZE) {
    const end = start + PIECE_SIZE;
    const isSaved = bridge.saveFile(id, name, await toBase64(blob.slice(start, end)), end >= blob.size);
    if (!isSaved) throw new Error('The phone could not save the file. Check its free space.');
  }
};

/** Hands a file to the browser's downloads, or to the Android app around the page. Throws when the app could not save it. */
export const downloadFile = async (blob: Blob, name: string): Promise<void> => {
  const bridge = (window as any).AndroidBridge;
  if (bridge) return saveInAndroidApp(bridge, blob, name);

  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  // Some browsers read the file only after the click, and a large one takes a while
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
};
