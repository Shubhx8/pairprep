/* global ListNode */
// eslint-disable-next-line @typescript-eslint/no-unused-vars
var reverseKGroup = function (head, k) {
  const dummy = new ListNode(0, head);
  let prevGroup = dummy;
  while (true) {
    let kth = prevGroup;
    for (let i = 0; i < k; i++) {
      kth = kth.next;
      if (!kth) return dummy.next;
    }
    const groupNext = kth.next;
    let prev = groupNext,
      cur = prevGroup.next;
    while (cur !== groupNext) {
      const nxt = cur.next;
      cur.next = prev;
      prev = cur;
      cur = nxt;
    }
    const tmp = prevGroup.next;
    prevGroup.next = kth;
    prevGroup = tmp;
  }
};
