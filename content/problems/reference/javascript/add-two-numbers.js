/* global ListNode */
// eslint-disable-next-line @typescript-eslint/no-unused-vars
var addTwoNumbers = function (l1, l2) {
  const dummy = new ListNode(0);
  let tail = dummy,
    carry = 0;
  while (l1 || l2 || carry) {
    let v = carry;
    if (l1) {
      v += l1.val;
      l1 = l1.next;
    }
    if (l2) {
      v += l2.val;
      l2 = l2.next;
    }
    carry = Math.floor(v / 10);
    tail.next = new ListNode(v % 10);
    tail = tail.next;
  }
  return dummy.next;
};
