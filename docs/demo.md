# Three-minute Winter Hacks demonstration

Record the **AWS SAM Local** version, not browser simulation. The original stack runs locally; use both smoke tests first. Keep the final YouTube video under 3 minutes and make it public or unlisted.

| Time | Show / say |
| --- | --- |
| 0:00–0:20 | "Aarav has a 9 AM university appointment, but fog delays his train until 9:40. The office is fully booked. A direct swap fails because the 9:40 student cannot come at 9. FogRotate finds a safe exchange instead of cancelling him." |
| 0:20–0:50 | Show the actual dashboard and AWS SAM Local label. Select 9:40, report fog delay and show 2/3 feasible. Click Find safe exchange; explain the three-way graph. |
| 0:50–1:20 | Show that commitment is locked. Open one student's review link in a separate tab, accept the new slot and return to the office view. Refresh consent. Approve the remaining students using review links or explicitly labelled demo shortcuts. |
| 1:20–1:45 | Commit; show 3/3 feasible, one recovered, three moves, zero additional slots. Verify saved schedule and show the receipt/read-back. |
| 1:45–2:05 | Reset, select 10:00, report and find exchange: no match, no bookings changed. This is a safety feature, not a crash. |
| 2:05–2:40 | Open Manage appointments and load 30 samples with exchange size 10 and three open slots. Show the ten-person recommendation and open the student portal; reserve one open slot. Show the frontend HTTP smoke test result confirming the ten-person atomic commit. Cloud deployment is pending account activation. |
| 2:40–2:55 | Recap: keep existing capacity, give students a choice, verify every move. The student booking and delay-reporting portal is implemented; real university identity integration remains future work. |

Do not claim a live AWS deployment or real-world measured impact. The synthetic demo proves the scheduling invariant, not university adoption.
