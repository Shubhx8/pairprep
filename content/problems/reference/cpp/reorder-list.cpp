class Solution {
public:
    void reorderList(ListNode* head) {
        if (!head || !head->next) return;
        ListNode *slow = head, *fast = head;
        while (fast->next && fast->next->next) { slow = slow->next; fast = fast->next->next; }
        ListNode* second = slow->next;
        slow->next = nullptr;
        ListNode* prev = nullptr;
        while (second) { ListNode* nxt = second->next; second->next = prev; prev = second; second = nxt; }
        ListNode *a = head, *b = prev;
        while (b) {
            ListNode *na = a->next, *nb = b->next;
            a->next = b; b->next = na;
            a = na; b = nb;
        }
    }
};
