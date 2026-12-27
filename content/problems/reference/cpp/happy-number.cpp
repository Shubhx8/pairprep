class Solution {
public:
    int nxt(int x) {
        int s = 0;
        while (x) { int d = x % 10; s += d * d; x /= 10; }
        return s;
    }
    bool isHappy(int n) {
        int slow = n, fast = nxt(n);
        while (fast != 1 && slow != fast) { slow = nxt(slow); fast = nxt(nxt(fast)); }
        return fast == 1;
    }
};
