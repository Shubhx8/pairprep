// eslint-disable-next-line @typescript-eslint/no-unused-vars
var mergeKLists = function (lists) {
  const out = [];
  const heap = [];
  const push = (x) => {
    heap.push(x);
    let i = heap.length - 1;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (heap[p][0] <= heap[i][0]) break;
      const t = heap[p];
      heap[p] = heap[i];
      heap[i] = t;
      i = p;
    }
  };
  const pop = () => {
    const top = heap[0];
    const last = heap.pop();
    if (heap.length) {
      heap[0] = last;
      let i = 0;
      while (true) {
        let s = i,
          l = 2 * i + 1,
          r = 2 * i + 2;
        if (l < heap.length && heap[l][0] < heap[s][0]) s = l;
        if (r < heap.length && heap[r][0] < heap[s][0]) s = r;
        if (s === i) break;
        const t = heap[s];
        heap[s] = heap[i];
        heap[i] = t;
        i = s;
      }
    }
    return top;
  };
  for (let i = 0; i < lists.length; i++) {
    if (lists[i].length) push([lists[i][0], i, 0]);
  }
  while (heap.length) {
    const [val, li, idx] = pop();
    out.push(val);
    if (idx + 1 < lists[li].length) push([lists[li][idx + 1], li, idx + 1]);
  }
  return out;
};
