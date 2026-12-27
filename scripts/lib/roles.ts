/** What each test account can do in the sample elections (scripts/lib/seed.ts). */
export const ROLES: Record<number, string> = {
  0: "Admin of #1 Student Council, #3 Robotics Club, #5 Hostel Mess, #6 Sports Captain, #7 Alumni Board (deployer)",
  1: "Admin of #2 Library Hours, #4 Cultural Fest",
  2: "Voter: voted #1, #3, #4 · sealed a secret vote in #6 · registered #2, #5",
  3: "Voter: voted #1, #3, #4 · sealed a secret vote in #6 · registered #2, #5",
  4: "Voter: voted #1, #3 · registered #5 · can seal a secret vote in #6 · on the #7 allowlist",
  5: "Voter: registered #1 (not voted), voted #3 · can seal a secret vote in #6 · on the #7 allowlist",
  6: "Voter: registered #1 (not voted) · on the #7 allowlist",
  7: "Not registered or listed anywhere (use to see the read-only / ineligible states)",
};
