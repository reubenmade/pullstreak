export interface SubjectCutoutProgress {
  label: string;
  fraction: number | null;
}

export async function createSubjectCutout(
  file: File,
  onProgress?: (progress: SubjectCutoutProgress) => void,
): Promise<HTMLImageElement> {
  onProgress?.({ label: 'loading subject model', fraction: null });
  const { removeBackground } = await import('@imgly/background-removal');

  const result = await removeBackground(file, {
    model: 'isnet_quint8',
    publicPath: new URL('/models/', window.location.origin).toString(),
    output: {
      format: 'image/png',
      quality: 0.92,
    },
    progress: (_key: string, current: number, total: number) => {
      onProgress?.({
        label: 'finding subject',
        fraction: total > 0 ? current / total : null,
      });
    },
  });

  const url = URL.createObjectURL(result);
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = reject;
    image.src = url;
  });
}
