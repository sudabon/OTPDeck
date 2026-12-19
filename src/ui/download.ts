const urls = new Set<string>();
function release(url: string) {
  if (urls.delete(url)) URL.revokeObjectURL(url);
}
export function clearDownloads() {
  urls.forEach(release);
}
export function saveBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  urls.add(url);
  try {
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    link.click();
  } finally {
    setTimeout(() => release(url), 0);
  }
}
