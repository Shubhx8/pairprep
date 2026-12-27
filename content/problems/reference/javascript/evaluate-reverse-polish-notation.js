// eslint-disable-next-line @typescript-eslint/no-unused-vars
var evalRPN = function (tokens) {
  const st = [];
  for (const tok of tokens) {
    if (tok === "+" || tok === "-" || tok === "*" || tok === "/") {
      const b = st.pop();
      const a = st.pop();
      if (tok === "+") st.push(a + b);
      else if (tok === "-") st.push(a - b);
      else if (tok === "*") st.push(a * b);
      else st.push(Math.trunc(a / b));
    } else {
      st.push(Number(tok));
    }
  }
  return st[0];
};
