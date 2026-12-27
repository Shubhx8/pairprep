class Solution {
public:
    bool isPalindrome(ListNode* head) {
        ListNode *slow = head, *fast = head;
        while (fast && fast->next) { slow = slow->next; fast = fast->next->next; }
        ListNode* prev = nullptr;
        while (slow) { ListNode* nxt = slow->next; slow->next = prev; prev = slow; slow = nxt; }
        ListNode *l = head, *r = prev;
        while (r) {
            if (l->val != r->val) return false;
            l = l->next; r = r->next;
        }
        return true;
    }
};
