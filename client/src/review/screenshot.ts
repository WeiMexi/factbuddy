import { maxImageBytes, type AnalyzeRequest } from '../../../src/types/factbuddy';

type Screenshot = NonNullable<AnalyzeRequest['image']>;
export type DraftImage = Screenshot & { name: string; preview: string };

export async function prepareScreenshot(file: File): Promise<DraftImage> {
  const mime = file.type || (/\.png$/i.test(file.name) ? 'image/png' : /\.jpe?g$/i.test(file.name) ? 'image/jpeg' : '');
  if (mime !== 'image/png' && mime !== 'image/jpeg') throw new Error('请选择 PNG/JPG 截图。');
  const url = URL.createObjectURL(file);
  const image = new Image();
  let blob: Blob = file;
  let mimeType: Screenshot['mimeType'] = mime;
  try {
    image.src = url;
    await image.decode();
    const longEdge = Math.max(image.naturalWidth, image.naturalHeight);
    if (!longEdge) throw new Error('截图没有可用像素。');
    if (longEdge > 1600 || file.size > maxImageBytes) {
      const scale = Math.min(1, 1600 / longEdge);
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
      canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
      const context = canvas.getContext('2d', { alpha: false });
      if (!context) throw new Error('当前浏览器无法压缩截图。');
      context.fillStyle = '#fff';
      context.fillRect(0, 0, canvas.width, canvas.height);
      context.drawImage(image, 0, 0, canvas.width, canvas.height);
      blob = await new Promise<Blob>((resolve, reject) => canvas.toBlob(result => {
        if (result?.type === 'image/jpeg') resolve(result);
        else reject(new Error('无法压缩截图。'));
      }, 'image/jpeg', 0.85));
      mimeType = 'image/jpeg';
    }
  } finally { URL.revokeObjectURL(url); }
  if (blob.size > maxImageBytes) throw new Error('压缩后截图仍大于 5 MB，请尝试裁剪。');
  const base64 = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const value = typeof reader.result === 'string' ? reader.result.split(',')[1] : undefined;
      if (value) resolve(value);
      else reject(new Error('无法读取截图。'));
    };
    reader.onerror = () => reject(new Error('无法读取截图。'));
    reader.readAsDataURL(blob);
  });
  return { name: file.name, mimeType, base64, preview: 'data:' + mimeType + ';base64,' + base64 };
}
