import { byDepthAndWeight, screen } from '../../engine/sizing';
import type { Screening } from '../../model/design';

self.onmessage = ({ data }: MessageEvent<Screening>) => {
  const { input, cv, basis } = data;
  const rows = Object.keys(cv.strengths.value).flatMap((species, index) => {
    const batch = screen(input, cv, basis, [species]);
    self.postMessage({ done: (index + 1) * batch.length });
    return batch;
  });
  self.postMessage({ rows: rows.sort(byDepthAndWeight) });
};
