// Downscale receipt photos in the browser before upload/AI: phone photos are
// 5–12 MB; ~1600px JPEG is plenty for reading a receipt and keeps both the
// database and API payloads small.
const MAX_DIM = 1600;

/** File -> { data (base64, no prefix), mime, filename } */
export function compressImage(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      const scale = Math.min(1, MAX_DIM / Math.max(img.width, img.height));
      const canvas = document.createElement('canvas');
      canvas.width = Math.round(img.width * scale);
      canvas.height = Math.round(img.height * scale);
      canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
      const dataUrl = canvas.toDataURL('image/jpeg', 0.85);
      resolve({
        data: dataUrl.split(',')[1],
        mime: 'image/jpeg',
        filename: (file.name || 'receipt').replace(/\.[^.]+$/, '') + '.jpg',
      });
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('Could not read that image file.'));
    };
    img.src = url;
  });
}
