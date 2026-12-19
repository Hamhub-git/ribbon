/** Avatar gradients and EXIF-stripping offscreen Canvas square cropper (lazy-only). */

export const AVATAR_GRADIENTS: readonly string[] = [
  'linear-gradient(135deg,#d97c9d,#8f5c9e)',
  'linear-gradient(135deg,#d69c87,#b45573)',
  'linear-gradient(135deg,#8c7ce0,#c98bb6)',
  'linear-gradient(135deg,#4f8ca8,#7f6fb8)',
  'linear-gradient(135deg,#358f7e,#6b8db8)',
  'linear-gradient(135deg,#c9647a,#d4a373)',
  'linear-gradient(135deg,#9f4e74,#4a2848)',
  'linear-gradient(135deg,#5a67a8,#8b5e83)',
];

const MAX_AVATAR_BYTES = 10 * 1024 * 1024;
const AVATAR_SIZE = 256;
const BACKDROP_MAX = 1280;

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

export async function processBackdropImage(file: File): Promise<string> {
  if (!file.type.startsWith('image/')) {
    throw new Error('请选择图片文件（PNG / JPG / WebP）');
  }
  if (file.size > MAX_AVATAR_BYTES) {
    throw new Error('背景图片大小不能超过 10 MB');
  }
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('图片解码失败，请更换其他图片'));
      el.src = url;
    });
    const iw = img.naturalWidth || img.width;
    const ih = img.naturalHeight || img.height;
    if (iw <= 0 || ih <= 0) throw new Error('无效图片尺寸');
    const sc = Math.min(1, BACKDROP_MAX / Math.max(iw, ih));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(iw * sc));
    canvas.height = Math.max(1, Math.round(ih * sc));
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas 不可用');
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL('image/jpeg', 0.82);
  } finally {
    URL.revokeObjectURL(url);
  }
}
