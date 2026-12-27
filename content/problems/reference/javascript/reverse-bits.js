// eslint-disable-next-line @typescript-eslint/no-unused-vars
var reverseBits = function (n) {
  let u = n >>> 0,
    res = 0;
  for (let i = 0; i < 32; i++) {
    res = ((res << 1) | (u & 1)) >>> 0;
    u >>>= 1;
  }
  return res >>> 0;
};
