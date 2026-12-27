// eslint-disable-next-line @typescript-eslint/no-unused-vars
var floodFill = function (image, sr, sc, color) {
  const orig = image[sr][sc];
  if (orig === color) return image;
  const m = image.length,
    n = image[0].length;
  const q = [[sr, sc]];
  image[sr][sc] = color;
  let head = 0;
  while (head < q.length) {
    const [r, c] = q[head++];
    for (const [dr, dc] of [
      [1, 0],
      [-1, 0],
      [0, 1],
      [0, -1],
    ]) {
      const nr = r + dr,
        nc = c + dc;
      if (nr >= 0 && nr < m && nc >= 0 && nc < n && image[nr][nc] === orig) {
        image[nr][nc] = color;
        q.push([nr, nc]);
      }
    }
  }
  return image;
};
