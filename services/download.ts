/** Hands a file to the browser's downloads. */
export const downloadFile = (blob: Blob, name: string): void => {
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
