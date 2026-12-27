// eslint-disable-next-line @typescript-eslint/no-unused-vars
var calPoints = function (operations) {
  const st = [];
  for (const op of operations) {
    if (op === "+") st.push(st[st.length - 1] + st[st.length - 2]);
    else if (op === "D") st.push(st[st.length - 1] * 2);
    else if (op === "C") st.pop();
    else st.push(Number(op));
  }
  let total = 0;
  for (const x of st) total += x;
  return total;
};
