// eslint-disable-next-line @typescript-eslint/no-unused-vars
var carFleet = function (target, position, speed) {
  const n = position.length;
  const cars = new Array(n);
  for (let i = 0; i < n; i++) cars[i] = [position[i], speed[i]];
  cars.sort((a, b) => b[0] - a[0]);
  let fleets = 0,
    maxTime = 0;
  for (const [p, s] of cars) {
    const t = (target - p) / s;
    if (t > maxTime) {
      fleets++;
      maxTime = t;
    }
  }
  return fleets;
};
