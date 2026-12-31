## A queue that keeps offline changes must let the newest choice win

Making a waiting change survive a refresh also makes it survive the person changing their mind: an invitation rejected
offline and accepted online was rejected again by the next sync (review of PR #1726, #1704). When a change starts to
wait, list the ways a newer choice can contradict it, online and offline, and test what was SENT; "nothing is waiting"
is also true when the old choice went last. Replace in the safe direction only: a new add must not cancel a waiting
removal when the add cannot take access away.
