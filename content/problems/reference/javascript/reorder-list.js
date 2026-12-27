// eslint-disable-next-line @typescript-eslint/no-unused-vars
var reorderList = function (head) {
  if (!head || !head.next) return;
  let slow = head,
    fast = head;
  while (fast.next && fast.next.next) {
    slow = slow.next;
    fast = fast.next.next;
  }
  let second = slow.next;
  slow.next = null;
  let prev = null;
  while (second) {
    const nxt = second.next;
    second.next = prev;
    prev = second;
    second = nxt;
  }
  let a = head,
    b = prev;
  while (b) {
    const na = a.next,
      nb = b.next;
    a.next = b;
    b.next = na;
    a = na;
    b = nb;
  }
};
