// eslint-disable-next-line @typescript-eslint/no-unused-vars
var reverseList = function (head) {
  let prev = null,
    cur = head;
  while (cur) {
    const nxt = cur.next;
    cur.next = prev;
    prev = cur;
    cur = nxt;
  }
  return prev;
};
