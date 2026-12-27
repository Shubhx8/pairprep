// eslint-disable-next-line @typescript-eslint/no-unused-vars
var isPalindrome = function (head) {
  let slow = head,
    fast = head;
  while (fast && fast.next) {
    slow = slow.next;
    fast = fast.next.next;
  }
  let prev = null;
  while (slow) {
    const nxt = slow.next;
    slow.next = prev;
    prev = slow;
    slow = nxt;
  }
  let l = head,
    r = prev;
  while (r) {
    if (l.val !== r.val) return false;
    l = l.next;
    r = r.next;
  }
  return true;
};
