// SPDX-License-Identifier: BSL-1.0
pragma solidity ^0.8.24;

import {MerkleProof} from "@openzeppelin/contracts/utils/cryptography/MerkleProof.sol";

/// @title Ostrakon
/// @notice Multi-election registry with per-election admins, forward-only phases, an address
///         allowlist and on-chain tallies. Two ballot modes:
///         - open:   Registration -> Voting -> Ended. `vote` records the choice immediately.
///         - secret: Registration -> Voting -> Reveal -> Ended (commit-reveal). During Voting a voter
///                   submits only a hash of (choice, salt); the choice becomes public when the voter
///                   reveals it in the Reveal phase. Unrevealed commitments are never counted.
/// @dev    Open ballots are NOT secret: the candidate index is in `vote` calldata and the `Voted`
///         event. Secret ballots hide the choice only until it is revealed. No external calls, no ether.
contract Ostrakon {
    // ------------------------------------------------------------------ types

    /// @dev Open-ballot elections never enter `Reveal`.
    enum Phase {
        Registration,
        Voting,
        Reveal,
        Ended
    }

    /// @dev Slot 0: admin(20) + votingStart(8) + storedPhase(1) + finalized(1) + tie(1) + winner(1).
    ///      Slot 1: votingEnd(8) + createdBlock(8) + totalVotes(8) + revealEnd(8).
    ///      Slot 2: secret(1) + committed(8) + pendingAdmin(20).
    ///      Slot 3: allowlistRoot.
    ///      Slot 4: revealStart(8).
    struct Election {
        address admin;
        uint64 votingStart;
        Phase storedPhase;
        bool finalized;
        bool tie;
        uint8 winner;
        uint64 votingEnd;
        uint64 createdBlock;
        uint64 totalVotes;
        uint64 revealEnd;
        bool secret;
        uint64 committed;
        address pendingAdmin;
        bytes32 allowlistRoot;
        uint64 revealStart;
        string allowlistUri;
        string name;
        string[] candidates;
        uint256[] tallies;
        address[] voters;
        mapping(address => bool) registered;
        /// @dev Open ballot: has voted. Secret ballot: has committed.
        mapping(address => bool) voted;
        mapping(address => bytes32) commitments;
        mapping(address => bool) revealed;
    }

    /// @notice Flat read model returned by `getElection` / `getElections`.
    struct ElectionView {
        uint256 id;
        address admin;
        string name;
        Phase phase;
        uint64 votingStart;
        uint64 votingEnd;
        uint64 createdBlock;
        uint256 candidateCount;
        uint256 voterCount;
        uint256 totalVotes;
        bool finalized;
        bool tie;
        uint8 winner;
        bool secret;
        uint64 revealEnd;
        uint256 committed;
        address pendingAdmin;
        bytes32 allowlistRoot;
        /// @dev Secret ballot: when Reveal opened (0 before that).
        uint64 revealStart;
    }

    // -------------------------------------------------------------- constants

    uint256 public constant MIN_CANDIDATES = 2;
    uint256 public constant MAX_CANDIDATES = 32;
    uint256 public constant MAX_CANDIDATE_NAME_BYTES = 64;
    uint256 public constant MAX_ELECTION_NAME_BYTES = 80;
    /// @notice Maximum addresses per `registerVoters` call. Sized so a full batch stays well under
    ///         a 30M block gas limit (see docs/SECURITY.md for the measured cost).
    uint256 public constant MAX_BATCH = 200;
    /// @notice Maximum page size for paginated views.
    uint256 public constant MAX_PAGE = 100;
    /// @notice Maximum length of an allowlist URI (where the admin publishes the Merkle tree).
    uint256 public constant MAX_URI_BYTES = 256;
    /// @notice Shortest Reveal phase while sealed votes are still unopened. Without it an admin could
    ///         open and close Reveal in one block and discard every sealed vote.
    uint64 public constant MIN_REVEAL_TIME = 1 hours;

    // ---------------------------------------------------------------- storage

    uint256 public electionCount;
    mapping(uint256 => Election) private _elections;

    // ----------------------------------------------------------------- events

    event ElectionCreated(
        uint256 indexed electionId,
        address indexed admin,
        string name,
        string[] candidates,
        uint64 votingStart,
        uint64 votingEnd,
        bool secret,
        uint64 revealEnd
    );
    event VoterRegistered(uint256 indexed electionId, address indexed voter);
    event PhaseChanged(uint256 indexed electionId, Phase from, Phase to, bool byTimestamp);
    /// @notice Open ballot: emitted by `vote`. Secret ballot: emitted by a successful `revealVote`.
    event Voted(uint256 indexed electionId, address indexed voter, uint256 candidateIndex);
    /// @notice Secret ballot: a voter's sealed commitment, recorded during Voting.
    event VoteCommitted(uint256 indexed electionId, address indexed voter, bytes32 commitment);
    event Finalized(uint256 indexed electionId, bool tie, uint256 winner, uint256 winningVotes, uint256 totalVotes);
    /// @notice Step 1 of 2: the admin nominated `pendingAdmin`, who must call `acceptAdmin`.
    ///         `pendingAdmin == address(0)` means a pending nomination was cancelled.
    event AdminTransferStarted(uint256 indexed electionId, address indexed admin, address indexed pendingAdmin);
    /// @notice Step 2 of 2: the nominee accepted and is now the admin.
    event AdminTransferred(uint256 indexed electionId, address indexed previousAdmin, address indexed newAdmin);
    /// @notice The admin published (or replaced, or cleared with 0) the Merkle root of eligible addresses.
    event AllowlistSet(uint256 indexed electionId, bytes32 root, string uri);

    // ----------------------------------------------------------------- errors

    error ElectionNotFound(uint256 electionId);
    error NotAdmin(uint256 electionId, address caller);
    error WrongPhase(uint256 electionId, Phase expected, Phase actual);
    error EmptyElectionName();
    error ElectionNameTooLong(uint256 length);
    error CandidateCountOutOfRange(uint256 count);
    error EmptyCandidateName(uint256 index);
    error CandidateNameTooLong(uint256 index, uint256 length);
    error DuplicateCandidate(uint256 first, uint256 second);
    error InvalidSchedule();
    error ScheduleNotReached(uint64 at);
    error RevealWindowOpen(uint64 until);
    error ZeroAddress();
    error AlreadyRegistered(address voter);
    error EmptyBatch();
    error BatchTooLarge(uint256 size, uint256 max);
    error NotRegistered(address voter);
    error AlreadyVoted(address voter);
    error InvalidCandidate(uint256 index, uint256 count);
    error AlreadyFinalized(uint256 electionId);
    error PageTooLarge(uint256 limit, uint256 max);
    error SecretBallot(uint256 electionId);
    error NotSecretBallot(uint256 electionId);
    error EmptyCommitment();
    error NothingToReveal(address voter);
    error AlreadyRevealed(address voter);
    error CommitmentMismatch(address voter);
    error NotPendingAdmin(uint256 electionId, address caller);
    error NoPendingAdmin(uint256 electionId);
    error NoAllowlist(uint256 electionId);
    error NotOnAllowlist(address voter);
    error UriTooLong(uint256 length);

    // -------------------------------------------------------------- modifiers

    modifier exists(uint256 electionId) {
        if (electionId == 0 || electionId > electionCount) revert ElectionNotFound(electionId);
        _;
    }

    modifier onlyAdmin(uint256 electionId) {
        if (_elections[electionId].admin != msg.sender) revert NotAdmin(electionId, msg.sender);
        _;
    }

    // ------------------------------------------------------- admin functions

    /// @notice Create an open-ballot election. The caller becomes its admin. Candidates are fixed forever.
    /// @param name        Election name, 1..80 bytes.
    /// @param candidates  2..32 unique, non-empty names of at most 64 bytes each (compared byte-exact).
    /// @param votingStart Optional unix time (0 = unset) at which Voting opens automatically.
    ///                    When set, it must be in the future, because registration closes when voting
    ///                    opens, and the admin cannot open voting earlier.
    /// @param votingEnd   Optional unix time (0 = unset) at which voting closes automatically.
    ///                    When set, the admin cannot close voting earlier. Must be in the future and
    ///                    after `votingStart` if both are set.
    /// @return electionId The new election's id (ids start at 1).
    function createElection(string calldata name, string[] calldata candidates, uint64 votingStart, uint64 votingEnd)
        external
        returns (uint256 electionId)
    {
        return _create(name, candidates, votingStart, votingEnd, false, 0);
    }

    /// @notice Create a secret-ballot (commit-reveal) election. Same rules as `createElection`, plus
    ///         a Reveal phase between Voting and Ended. `votingEnd`, when set, closes Voting into Reveal.
    /// @param revealEnd Optional unix time (0 = unset) at which Reveal closes into Ended. Requires
    ///                  `votingEnd` to be set and must be at least `MIN_REVEAL_TIME` after it, so a
    ///                  schedule can never skip the reveal window.
    /// @return electionId The new election's id.
    function createSecretElection(
        string calldata name,
        string[] calldata candidates,
        uint64 votingStart,
        uint64 votingEnd,
        uint64 revealEnd
    ) external returns (uint256 electionId) {
        if (
            revealEnd != 0 && (votingEnd == 0 || revealEnd < MIN_REVEAL_TIME || revealEnd - MIN_REVEAL_TIME < votingEnd)
        ) {
            revert InvalidSchedule();
        }
        return _create(name, candidates, votingStart, votingEnd, true, revealEnd);
    }

    /// @notice Register one voter. Admin only, Registration phase only.
    /// @dev Reverts on zero address or an already-registered voter.
    function registerVoter(uint256 electionId, address voter) external exists(electionId) onlyAdmin(electionId) {
        Election storage e = _elections[electionId];
        _requirePhase(electionId, e, Phase.Registration);
        if (voter == address(0)) revert ZeroAddress();
        if (e.registered[voter]) revert AlreadyRegistered(voter);
        _register(electionId, e, voter);
    }

    /// @notice Register up to `MAX_BATCH` voters. Admin only, Registration phase only.
    /// @dev Zero addresses, duplicates inside the batch and already-registered voters are skipped
    ///      silently; one `VoterRegistered` event is emitted per newly registered address.
    /// @return added Number of addresses actually registered.
    function registerVoters(uint256 electionId, address[] calldata voters)
        external
        exists(electionId)
        onlyAdmin(electionId)
        returns (uint256 added)
    {
        uint256 n = voters.length;
        if (n == 0) revert EmptyBatch();
        if (n > MAX_BATCH) revert BatchTooLarge(n, MAX_BATCH);
        Election storage e = _elections[electionId];
        _requirePhase(electionId, e, Phase.Registration);
        for (uint256 i = 0; i < n; ++i) {
            address v = voters[i];
            if (v == address(0) || e.registered[v]) continue;
            _register(electionId, e, v);
            ++added;
        }
    }

    /// @notice Move the election one phase forward. Admin only.
    /// @dev If a schedule timestamp is set for the next step it must already have passed; if it has
    ///      passed, the phase has already moved (lazily) and this call just records it. Open ballots
    ///      go Voting -> Ended; secret ballots go Voting -> Reveal -> Ended. An unscheduled Reveal can
    ///      be closed once every sealed vote is revealed, or after `MIN_REVEAL_TIME`.
    function advancePhase(uint256 electionId) external exists(electionId) onlyAdmin(electionId) {
        Election storage e = _elections[electionId];
        _syncPhase(electionId, e);
        Phase p = e.storedPhase;
        if (p == Phase.Ended) revert WrongPhase(electionId, Phase.Voting, Phase.Ended);
        // A set timestamp that had passed would already have synced the phase above, so any set
        // timestamp for the next step is still in the future here.
        if (p == Phase.Registration) {
            if (e.votingStart != 0) revert ScheduleNotReached(e.votingStart);
            _setPhase(electionId, e, Phase.Voting, false);
        } else if (p == Phase.Voting) {
            if (e.votingEnd != 0) revert ScheduleNotReached(e.votingEnd);
            _setPhase(electionId, e, e.secret ? Phase.Reveal : Phase.Ended, false);
        } else {
            if (e.revealEnd != 0) revert ScheduleNotReached(e.revealEnd);
            uint64 until = e.revealStart + MIN_REVEAL_TIME;
            // forge-lint: disable-next-line(block-timestamp) a coarse lower bound; see SECURITY.md S-2
            if (e.totalVotes < e.committed && block.timestamp < until) revert RevealWindowOpen(until);
            _setPhase(electionId, e, Phase.Ended, false);
        }
    }

    /// @notice Step 1 of a two-step admin hand-over: nominate `newAdmin`. Admin only, any phase.
    ///         The current admin keeps full control until the nominee calls `acceptAdmin`, so a
    ///         mistyped address can never take (or lose) the election. Nominating again replaces
    ///         the previous nominee.
    function transferAdmin(uint256 electionId, address newAdmin) external exists(electionId) onlyAdmin(electionId) {
        if (newAdmin == address(0)) revert ZeroAddress();
        _elections[electionId].pendingAdmin = newAdmin;
        emit AdminTransferStarted(electionId, msg.sender, newAdmin);
    }

    /// @notice Withdraw a pending nomination. Admin only.
    function cancelAdminTransfer(uint256 electionId) external exists(electionId) onlyAdmin(electionId) {
        Election storage e = _elections[electionId];
        if (e.pendingAdmin == address(0)) revert NoPendingAdmin(electionId);
        e.pendingAdmin = address(0);
        emit AdminTransferStarted(electionId, msg.sender, address(0));
    }

    /// @notice Step 2: the nominated address accepts and becomes the admin.
    function acceptAdmin(uint256 electionId) external exists(electionId) {
        Election storage e = _elections[electionId];
        if (e.pendingAdmin == address(0) || e.pendingAdmin != msg.sender) {
            revert NotPendingAdmin(electionId, msg.sender);
        }
        address prev = e.admin;
        e.admin = msg.sender;
        e.pendingAdmin = address(0);
        emit AdminTransferred(electionId, prev, msg.sender);
    }

    /// @notice Publish the Merkle root of eligible addresses, for electorates too large to register
    ///         one by one. Admin only, Registration phase only, so the list is frozen once voting
    ///         opens. Listed voters then register themselves with a proof (`registerWithProof`, or
    ///         in the same transaction as their vote). Setting it again replaces it; 0 removes it.
    ///         Explicit registration (`registerVoter[s]`) keeps working alongside it.
    /// @param root Root of an OpenZeppelin StandardMerkleTree over `["address"]` leaves, i.e. leaf =
    ///             keccak256(bytes.concat(keccak256(abi.encode(voter)))).
    /// @param uri  Where the admin publishes the full tree so voters can derive their proof
    ///             (at most 256 bytes; informational, not verified on chain).
    function setAllowlist(uint256 electionId, bytes32 root, string calldata uri)
        external
        exists(electionId)
        onlyAdmin(electionId)
    {
        Election storage e = _elections[electionId];
        _requirePhase(electionId, e, Phase.Registration);
        uint256 len = bytes(uri).length;
        if (len > MAX_URI_BYTES) revert UriTooLong(len);
        e.allowlistRoot = root;
        e.allowlistUri = uri;
        emit AllowlistSet(electionId, root, uri);
    }

    // ------------------------------------------------------ public functions

    /// @notice Open ballot: cast one vote. Caller must be registered, not have voted, and the
    ///         election must be in the Voting phase (manually or by schedule).
    /// @dev No external calls. Not secret: `candidateIndex` is public in calldata and the event.
    function vote(uint256 electionId, uint256 candidateIndex) external exists(electionId) {
        _vote(electionId, _elections[electionId], candidateIndex);
    }

    /// @notice Register yourself from the election's Merkle allowlist. Registration or Voting phase,
    ///         so listed voters can claim their place up to (and in the same step as) voting.
    function registerWithProof(uint256 electionId, bytes32[] calldata proof) external exists(electionId) {
        Election storage e = _elections[electionId];
        Phase p = _syncPhase(electionId, e);
        if (p != Phase.Registration && p != Phase.Voting) revert WrongPhase(electionId, Phase.Voting, p);
        if (e.registered[msg.sender]) revert AlreadyRegistered(msg.sender);
        _registerByProof(electionId, e, proof);
    }

    /// @notice Open ballot: register from the allowlist (if not yet registered) and vote, in one transaction.
    function voteWithProof(uint256 electionId, uint256 candidateIndex, bytes32[] calldata proof)
        external
        exists(electionId)
    {
        Election storage e = _elections[electionId];
        if (!e.registered[msg.sender]) {
            if (e.secret) revert SecretBallot(electionId);
            _requirePhase(electionId, e, Phase.Voting);
            _registerByProof(electionId, e, proof);
        }
        _vote(electionId, e, candidateIndex);
    }

    /// @notice Secret ballot: register from the allowlist (if not yet registered) and seal a vote, in one transaction.
    function commitVoteWithProof(uint256 electionId, bytes32 commitment, bytes32[] calldata proof)
        external
        exists(electionId)
    {
        Election storage e = _elections[electionId];
        if (!e.registered[msg.sender]) {
            if (!e.secret) revert NotSecretBallot(electionId);
            _requirePhase(electionId, e, Phase.Voting);
            _registerByProof(electionId, e, proof);
        }
        _commit(electionId, e, commitment);
    }

    function _vote(uint256 electionId, Election storage e, uint256 candidateIndex) private {
        if (e.secret) revert SecretBallot(electionId);
        _requirePhase(electionId, e, Phase.Voting);
        if (!e.registered[msg.sender]) revert NotRegistered(msg.sender);
        if (e.voted[msg.sender]) revert AlreadyVoted(msg.sender);
        uint256 n = e.tallies.length;
        if (candidateIndex >= n) revert InvalidCandidate(candidateIndex, n);

        e.voted[msg.sender] = true;
        unchecked {
            // Bounded by voter count (< 2^64 in practice: each voter costs >40k gas to register).
            e.tallies[candidateIndex] += 1;
            e.totalVotes += 1;
        }
        // forge-lint: disable-next-line(reentrancy-events) false positive: MerkleProof is an inlined internal library; the bytecode has no CALL-family opcodes (see SECURITY.md)
        emit Voted(electionId, msg.sender, candidateIndex);
    }

    /// @notice Secret ballot: submit a sealed vote during Voting. One per registered voter, final.
    /// @param commitment `keccak256(abi.encode(block.chainid, address(this), electionId, voter,
    ///                   candidateIndex, salt))` with a random 32-byte `salt`. Compute it locally:
    ///                   asking a node to compute it would disclose the choice to that node.
    function commitVote(uint256 electionId, bytes32 commitment) external exists(electionId) {
        _commit(electionId, _elections[electionId], commitment);
    }

    function _commit(uint256 electionId, Election storage e, bytes32 commitment) private {
        if (!e.secret) revert NotSecretBallot(electionId);
        _requirePhase(electionId, e, Phase.Voting);
        if (!e.registered[msg.sender]) revert NotRegistered(msg.sender);
        if (e.voted[msg.sender]) revert AlreadyVoted(msg.sender);
        if (commitment == bytes32(0)) revert EmptyCommitment();

        e.voted[msg.sender] = true;
        e.commitments[msg.sender] = commitment;
        unchecked {
            e.committed += 1; // bounded by voter count
        }
        // forge-lint: disable-next-line(reentrancy-events) false positive: MerkleProof is an inlined internal library; the bytecode has no CALL-family opcodes (see SECURITY.md)
        emit VoteCommitted(electionId, msg.sender, commitment);
    }

    /// @notice Secret ballot: open your commitment during Reveal. The vote is counted and becomes
    ///         public (`Voted` event). A commitment that is never revealed is never counted.
    /// @dev The commitment binds chain, contract, election and voter, so it cannot be replayed by
    ///      another voter, in another election, or on another deployment.
    function revealVote(uint256 electionId, uint256 candidateIndex, bytes32 salt) external exists(electionId) {
        Election storage e = _elections[electionId];
        if (!e.secret) revert NotSecretBallot(electionId);
        _requirePhase(electionId, e, Phase.Reveal);
        bytes32 c = e.commitments[msg.sender];
        if (c == bytes32(0)) revert NothingToReveal(msg.sender);
        if (e.revealed[msg.sender]) revert AlreadyRevealed(msg.sender);
        if (keccak256(abi.encode(block.chainid, address(this), electionId, msg.sender, candidateIndex, salt)) != c) {
            revert CommitmentMismatch(msg.sender);
        }
        uint256 n = e.tallies.length;
        if (candidateIndex >= n) revert InvalidCandidate(candidateIndex, n);

        e.revealed[msg.sender] = true;
        unchecked {
            e.tallies[candidateIndex] += 1;
            e.totalVotes += 1;
        }
        // forge-lint: disable-next-line(reentrancy-events) false positive: MerkleProof is an inlined internal library; the bytecode has no CALL-family opcodes (see SECURITY.md)
        emit Voted(electionId, msg.sender, candidateIndex);
    }

    /// @notice Compute and record the result. Anyone may call once the election has Ended.
    /// @dev `winner` is the lowest index with the top tally; `tie` is true when more than one
    ///      candidate shares the top tally (including the zero-vote case).
    function finalize(uint256 electionId) external exists(electionId) {
        Election storage e = _elections[electionId];
        _requirePhase(electionId, e, Phase.Ended);
        if (e.finalized) revert AlreadyFinalized(electionId);

        uint256 n = e.tallies.length;
        uint256 best = 0;
        uint256 bestIdx = 0;
        bool tie = false;
        for (uint256 i = 0; i < n; ++i) {
            uint256 t = e.tallies[i];
            if (t > best || i == 0) {
                best = t;
                bestIdx = i;
                tie = false;
            } else if (t == best) {
                tie = true;
            }
        }
        e.finalized = true;
        e.tie = tie;
        // forge-lint: disable-next-line(unsafe-typecast) bestIdx < MAX_CANDIDATES (32)
        e.winner = uint8(bestIdx);
        emit Finalized(electionId, tie, bestIdx, best, e.totalVotes);
    }

    /// @notice Record a schedule-driven phase change on chain (emits `PhaseChanged`). Anyone may call.
    /// @dev Purely bookkeeping: reads already report the effective phase without this.
    function syncPhase(uint256 electionId) external exists(electionId) {
        _syncPhase(electionId, _elections[electionId]);
    }

    // ----------------------------------------------------------------- views

    /// @notice The effective phase: the later of the stored phase and the schedule.
    function phaseOf(uint256 electionId) external view exists(electionId) returns (Phase) {
        return _effectivePhase(_elections[electionId]);
    }

    /// @notice Summary of one election.
    function getElection(uint256 electionId) external view exists(electionId) returns (ElectionView memory) {
        return _view(electionId);
    }

    /// @notice Summaries of elections `offset+1 .. offset+limit` (ids are 1-based; `offset` is 0-based).
    function getElections(uint256 offset, uint256 limit) external view returns (ElectionView[] memory out) {
        if (limit > MAX_PAGE) revert PageTooLarge(limit, MAX_PAGE);
        uint256 total = electionCount;
        if (offset >= total) return new ElectionView[](0);
        uint256 end = offset + limit > total ? total : offset + limit;
        out = new ElectionView[](end - offset);
        for (uint256 i = offset; i < end; ++i) {
            out[i - offset] = _view(i + 1);
        }
    }

    /// @notice `voter`'s registration, vote-or-commit and reveal status for elections
    ///         `offset+1 .. offset+limit`, aligned with `getElections(offset, limit)`.
    function getVoterStatuses(address voter, uint256 offset, uint256 limit)
        external
        view
        returns (bool[] memory registered, bool[] memory voted, bool[] memory revealed)
    {
        if (limit > MAX_PAGE) revert PageTooLarge(limit, MAX_PAGE);
        uint256 total = electionCount;
        if (offset >= total) return (new bool[](0), new bool[](0), new bool[](0));
        uint256 end = offset + limit > total ? total : offset + limit;
        registered = new bool[](end - offset);
        voted = new bool[](end - offset);
        revealed = new bool[](end - offset);
        for (uint256 i = offset; i < end; ++i) {
            Election storage e = _elections[i + 1];
            registered[i - offset] = e.registered[voter];
            voted[i - offset] = e.voted[voter];
            revealed[i - offset] = e.revealed[voter];
        }
    }

    /// @notice Candidate names, in index order.
    function getCandidates(uint256 electionId) external view exists(electionId) returns (string[] memory) {
        return _elections[electionId].candidates;
    }

    /// @notice All tallies in one call, aligned with `getCandidates`. Secret ballots count revealed votes only.
    function getTallies(uint256 electionId) external view exists(electionId) returns (uint256[] memory) {
        return _elections[electionId].tallies;
    }

    /// @notice Whether `voter` is on the election's allowlist.
    function isRegistered(uint256 electionId, address voter) external view exists(electionId) returns (bool) {
        return _elections[electionId].registered[voter];
    }

    /// @notice Whether `voter` has cast a vote (open ballot) or committed one (secret ballot).
    function hasVoted(uint256 electionId, address voter) external view exists(electionId) returns (bool) {
        return _elections[electionId].voted[voter];
    }

    /// @notice Secret ballot: whether `voter` has revealed their commitment.
    function hasRevealed(uint256 electionId, address voter) external view exists(electionId) returns (bool) {
        return _elections[electionId].revealed[voter];
    }

    /// @notice Secret ballot: `voter`'s commitment (zero if none).
    function commitmentOf(uint256 electionId, address voter) external view exists(electionId) returns (bytes32) {
        return _elections[electionId].commitments[voter];
    }

    /// @notice The election's Merkle allowlist root (0 if none) and where its tree is published.
    function getAllowlist(uint256 electionId)
        external
        view
        exists(electionId)
        returns (bytes32 root, string memory uri)
    {
        Election storage e = _elections[electionId];
        return (e.allowlistRoot, e.allowlistUri);
    }

    /// @notice Number of registered voters (explicitly registered plus allowlist members who have claimed).
    function voterCount(uint256 electionId) external view exists(electionId) returns (uint256) {
        return _elections[electionId].voters.length;
    }

    /// @notice Registered voters `offset .. offset+limit-1` in registration order.
    /// @dev Public by design: the same list is derivable from `VoterRegistered` events.
    function getVoters(uint256 electionId, uint256 offset, uint256 limit)
        external
        view
        exists(electionId)
        returns (address[] memory out)
    {
        if (limit > MAX_PAGE) revert PageTooLarge(limit, MAX_PAGE);
        address[] storage all = _elections[electionId].voters;
        uint256 total = all.length;
        if (offset >= total) return new address[](0);
        uint256 end = offset + limit > total ? total : offset + limit;
        out = new address[](end - offset);
        for (uint256 i = offset; i < end; ++i) {
            out[i - offset] = all[i];
        }
    }

    // -------------------------------------------------------------- internal

    function _create(
        string calldata name,
        string[] calldata candidates,
        uint64 votingStart,
        uint64 votingEnd,
        bool secret,
        uint64 revealEnd
    ) private returns (uint256 electionId) {
        uint256 nameLen = bytes(name).length;
        if (nameLen == 0) revert EmptyElectionName();
        if (nameLen > MAX_ELECTION_NAME_BYTES) revert ElectionNameTooLong(nameLen);

        uint256 n = candidates.length;
        if (n < MIN_CANDIDATES || n > MAX_CANDIDATES) revert CandidateCountOutOfRange(n);

        bytes32[] memory hashes = new bytes32[](n);
        for (uint256 i = 0; i < n; ++i) {
            uint256 len = bytes(candidates[i]).length;
            // forge-lint: disable-next-line(require-revert-in-loop) fail fast on invalid input; n <= 32
            if (len == 0) revert EmptyCandidateName(i);
            // forge-lint: disable-next-line(require-revert-in-loop) fail fast on invalid input; n <= 32
            if (len > MAX_CANDIDATE_NAME_BYTES) revert CandidateNameTooLong(i, len);
            bytes32 h = keccak256(bytes(candidates[i]));
            for (uint256 j = 0; j < i; ++j) {
                // forge-lint: disable-next-line(require-revert-in-loop) fail fast on invalid input; n <= 32
                if (hashes[j] == h) revert DuplicateCandidate(j, i);
            }
            hashes[i] = h;
        }

        // A start that has already passed would open voting at once, before anyone can be registered.
        // forge-lint: disable-next-line(block-timestamp) schedules are coarse; see SECURITY.md S-1
        if (votingStart != 0 && votingStart <= block.timestamp) revert InvalidSchedule();
        if (votingEnd != 0) {
            // forge-lint: disable-next-line(block-timestamp) schedules are coarse; see SECURITY.md S-1
            if (votingEnd <= block.timestamp) revert InvalidSchedule();
            if (votingStart != 0 && votingStart >= votingEnd) revert InvalidSchedule();
        }

        electionId = ++electionCount;
        Election storage e = _elections[electionId];
        e.admin = msg.sender;
        e.name = name;
        e.votingStart = votingStart;
        e.votingEnd = votingEnd;
        e.secret = secret;
        e.revealEnd = revealEnd;
        // forge-lint: disable-next-line(unsafe-typecast) block numbers fit in 64 bits for ~10^11 years at 1 block/s
        e.createdBlock = uint64(block.number);
        for (uint256 i = 0; i < n; ++i) {
            e.candidates.push(candidates[i]);
        }
        e.tallies = new uint256[](n);

        emit ElectionCreated(electionId, msg.sender, name, candidates, votingStart, votingEnd, secret, revealEnd);
    }

    /// @dev Registers msg.sender if `proof` shows it is a leaf of the allowlist root.
    function _registerByProof(uint256 electionId, Election storage e, bytes32[] calldata proof) private {
        bytes32 root = e.allowlistRoot;
        if (root == bytes32(0)) revert NoAllowlist(electionId);
        bytes32 leaf = keccak256(bytes.concat(keccak256(abi.encode(msg.sender))));
        if (!MerkleProof.verifyCalldata(proof, root, leaf)) revert NotOnAllowlist(msg.sender);
        _register(electionId, e, msg.sender);
    }

    function _register(uint256 electionId, Election storage e, address voter) private {
        e.registered[voter] = true;
        e.voters.push(voter);
        // forge-lint: disable-next-line(reentrancy-events) false positive: MerkleProof is an inlined internal library; the bytecode has no CALL-family opcodes (see SECURITY.md)
        emit VoterRegistered(electionId, voter);
    }

    function _effectivePhase(Election storage e) private view returns (Phase) {
        Phase p = e.storedPhase;
        if (p == Phase.Ended) return p;
        uint64 rEnd = e.revealEnd; // only ever set on secret ballots, and only together with votingEnd
        // forge-lint: disable-next-line(block-timestamp) timestamp windows are a requirement; see SECURITY.md S-2
        if (rEnd != 0 && block.timestamp >= rEnd) return Phase.Ended;
        if (p == Phase.Reveal) return p;
        uint64 end = e.votingEnd;
        // forge-lint: disable-next-line(block-timestamp) timestamp windows are a requirement; see SECURITY.md S-2
        if (end != 0 && block.timestamp >= end) return e.secret ? Phase.Reveal : Phase.Ended;
        if (p == Phase.Voting) return p;
        uint64 start = e.votingStart;
        // forge-lint: disable-next-line(block-timestamp) timestamp windows are a requirement; see SECURITY.md S-2
        if (start != 0 && block.timestamp >= start) return Phase.Voting;
        return p;
    }

    /// @dev Reverts unless the effective phase is `expected`; records a lagging stored phase first.
    function _requirePhase(uint256 electionId, Election storage e, Phase expected) private {
        Phase actual = _syncPhase(electionId, e);
        if (actual != expected) revert WrongPhase(electionId, expected, actual);
    }

    function _syncPhase(uint256 electionId, Election storage e) private returns (Phase eff) {
        eff = _effectivePhase(e);
        if (eff != e.storedPhase) _setPhase(electionId, e, eff, true);
    }

    function _setPhase(uint256 electionId, Election storage e, Phase to, bool byTimestamp) private {
        Phase from = e.storedPhase;
        e.storedPhase = to;
        if (to == Phase.Reveal) {
            // forge-lint: disable-next-line(unsafe-typecast) block timestamps fit in 64 bits
            e.revealStart = byTimestamp ? e.votingEnd : uint64(block.timestamp);
        }
        // forge-lint: disable-next-line(reentrancy-events) false positive: MerkleProof is an inlined internal library; the bytecode has no CALL-family opcodes (see SECURITY.md)
        emit PhaseChanged(electionId, from, to, byTimestamp);
    }

    function _view(uint256 id) private view returns (ElectionView memory v) {
        Election storage e = _elections[id];
        v.id = id;
        v.admin = e.admin;
        v.name = e.name;
        v.phase = _effectivePhase(e);
        v.votingStart = e.votingStart;
        v.votingEnd = e.votingEnd;
        v.createdBlock = e.createdBlock;
        v.candidateCount = e.candidates.length;
        v.voterCount = e.voters.length;
        v.totalVotes = e.totalVotes;
        v.finalized = e.finalized;
        v.tie = e.tie;
        v.winner = e.winner;
        v.secret = e.secret;
        v.revealEnd = e.revealEnd;
        v.committed = e.committed;
        v.pendingAdmin = e.pendingAdmin;
        v.allowlistRoot = e.allowlistRoot;
        // Reveal opened by the schedule may not be recorded yet; report the scheduled time.
        v.revealStart = e.revealStart == 0 && v.phase == Phase.Reveal ? e.votingEnd : e.revealStart;
    }
}
