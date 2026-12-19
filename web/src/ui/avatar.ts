/** Avatar gradients and EXIF-stripping offscreen Canvas square cropper (lazy-only). */

export const AVATAR_GRADIENTS: readonly string[] = [
  'linear-gradient(135deg,#ff6aa2,#9b6bff)',
  'linear-gradient(135deg,#ff9a9e,#fecfef)',
  'linear-gradient(135deg,#a18cd1,#fbc2eb)',
  'linear-gradient(135deg,#64b5f6,#9b6bff)',
  'linear-gradient(135deg,#43e97b,#38f9d7)',
  'linear-gradient(135deg,#fa709a,#fee140)',
  'linear-gradient(135deg,#ff758c,#ff7eb3)',
  'linear-gradient(135deg,#667eea,#764ba2)',
];

const MAX_AVATAR_BYTES = 10 * 1024 * 1024;
const AVATAR_SIZE = 256;

export async function cropAvatarToDataUrl(file: File): Promise<string> {
  if (!file.type.startsWith('image/')) {
    throw new Error('请选择图片文件（PNG / JPG / WebP）');
  }
  if (file.size > MAX_AVATAR_BYTES) {
    throw new Error('图片大小不能超过 10 MB');
  }
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('图片解码失败，请更换其他图片'));
      el.src = url;
    });
    const side = Math.min(img.naturalWidth || img.width, img.naturalHeight || img.height);
    if (side <= 0) throw new Error('无效图片尺寸');
    const sx = Math.floor(((img.naturalWidth || img.width) - side) / 2);
    const sy = Math.floor(((img.naturalHeight || img.height) - side) / 2);
    const canvas = document.createElement('canvas');
    canvas.width = AVATAR_SIZE;
    canvas.height = AVATAR_SIZE;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas 不可用');
    // Drawing onto Canvas strips all EXIF / GPS / camera metadata automatically.
    ctx.drawImage(img, sx, sy, side, side, 0, 0, AVATAR_SIZE, AVATAR_SIZE);
    return canvas.toDataURL('image/jpeg', 0.85);
  } finally {
    URL.revokeObjectURL(url);
  }
}
