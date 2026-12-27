class Solution {
public:
    ListNode* sortList(ListNode* head) {
        if (!head || !head->next) return head;
        ListNode *slow = head, *fast = head->next;
        while (fast && fast->next) { slow = slow->next; fast = fast->next->next; }
        ListNode* mid = slow->next;
        slow->next = nullptr;
        ListNode* l = sortList(head);
        ListNode* r = sortList(mid);
        ListNode dummy(0);
        ListNode* tail = &dummy;
        while (l && r) {
            if (l->val <= r->val) { tail->next = l; l = l->next; }
            else { tail->next = r; r = r->next; }
            tail = tail->next;
        }
        tail->next = l ? l : r;
        return dummy.next;
    }
};
