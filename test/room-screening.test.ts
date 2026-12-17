import assert from 'node:assert/strict';
import {
  AdHocBooking,
  RoomRequirementConfig,
  ScreeningDraftMap,
} from '../src/types';
import { INITIAL_ROOMS, INITIAL_ROOM_SCREENING_CONFIGS } from '../src/data/initialData';
import { checkRoomAvailability, formatWhatsAppMessage } from '../src/utils/availabilityEngine';
import {
  buildBookingScreeningResponses,
  buildPicCommunicationInfo,
  evaluatePicCommunicationRequired,
  getActiveRoomScreeningConfig,
  getActiveScreeningQuestions,
  getRoomScreeningConfig,
  getVisibleFollowUps,
  normalizeWhatsappNumber,
  resolveRoomScreeningSyncDecision,
  shouldShowPicWhatsappAction,
  validateRoomRequirementConfig,
  validateScreeningResponses,
} from '../src/utils/screeningEngine';
import { sanitizeForFirestore, sanitizeRoomRequirementConfig } from '../src/lib/firebase';

function runRoomScreeningTests() {
  console.log('========================================================================');
  console.log('TEST SUITE: Generic Room Requirement Screening & PIC Communication');
  console.log('========================================================================\n');

  const configs: RoomRequirementConfig[] = [
    ...INITIAL_ROOM_SCREENING_CONFIGS,
    {
      roomId: 'MAKMAL_ALFA',
      screeningEnabled: true,
      questions: [
        {
          id: 'Q_SOFTWARE',
          prompt: 'Apakah perisian khusus yang diperlukan?',
          answerType: 'DROPDOWN',
          options: ['VS Code & Node.js', 'SQL Server / Oracle', 'Lain-lain'],
          required: true,
          order: 1,
          active: true,
          followUpFields: [
            {
              id: 'F_SOFTWARE_OTHER',
              label: 'Nyatakan nama perisian dan versi',
              inputType: 'SHORT_TEXT',
              required: true,
              triggerOperator: 'EQUALS',
              triggerValue: 'Lain-lain',
            },
          ],
        },
        {
          id: 'Q_PC_COUNT',
          prompt: 'Bilangan stesen PC diperlukan',
          answerType: 'NUMBER',
          required: true,
          order: 2,
          active: true,
        },
        {
          id: 'Q_TECH_NOTE',
          prompt: 'Catatan teknikal tambahan',
          answerType: 'SHORT_TEXT',
          required: false,
          order: 3,
          active: true,
        },
      ],
      picCommunication: {
        enabled: false,
        picName: '',
        picWhatsapp: '',
        triggerMode: 'ALWAYS_ON_BOOKING',
      },
      updatedAt: '2026-06-01T00:00:00.000Z',
    },
    {
      roomId: 'BK05',
      screeningEnabled: false,
      questions: [],
      picCommunication: {
        enabled: true,
        picName: 'Penjaga Blok A',
        picWhatsapp: '012-3456789',
        triggerMode: 'ALWAYS_ON_BOOKING',
        messageTemplate: 'Makluman {{id}} untuk {{roomName}} pada {{date}} ({{time}}) oleh {{applicantName}}.',
      },
      updatedAt: '2026-06-01T00:00:00.000Z',
    },
  ];

  // -------------------------------------------------------------------------
  // Scenario A: Room without screening configuration
  // -------------------------------------------------------------------------
  const unconfiguredActive = getActiveRoomScreeningConfig('BK01', configs);
  assert.equal(unconfiguredActive, null, 'Room without screening config returns null');
  assert.deepEqual(getActiveScreeningQuestions(unconfiguredActive), [], 'No screening questions for unconfigured room');
  const unconfiguredPic = buildPicCommunicationInfo(
    {
      id: 'BK-2026-001',
      roomId: 'BK01',
      roomName: 'BK01',
      date: '2026-08-10',
      startTime: '09:30',
      endTime: '10:30',
      applicantName: 'En. Ali',
      title: 'Kelas (BK01)',
    },
    getRoomScreeningConfig('BK01', configs),
    []
  );
  assert.equal(unconfiguredPic, undefined, 'No PIC info for unconfigured room');
  console.log('✔ Scenario A PASSED: Room without screening retains normal booking & zero PIC prompt.');

  // -------------------------------------------------------------------------
  // Scenario B: Screening YES -> conditional follow-up shown, validated, saved
  // -------------------------------------------------------------------------
  const dewanCfg = getActiveRoomScreeningConfig('DEWAN_BESAR', configs);
  assert.ok(dewanCfg, 'DEWAN_BESAR initial config exists');
  const dewanQuestions = getActiveScreeningQuestions(dewanCfg);
  assert.equal(dewanQuestions.length, 1);

  const visibleYes = getVisibleFollowUps(dewanQuestions[0], 'Ya');
  assert.equal(visibleYes.length, 1, 'YES displays conditional blue chair follow-up field');
  assert.equal(visibleYes[0].id, 'F_BLUE_CHAIRS_QTY');

  const invalidYesDraft: ScreeningDraftMap = {
    Q_BLUE_CHAIRS: { answer: 'Ya', followUps: {} },
  };
  const missingFollowUpCheck = validateScreeningResponses(dewanQuestions, invalidYesDraft);
  assert.equal(missingFollowUpCheck.valid, false, 'Missing mandatory follow-up blocks save');
  assert.ok(missingFollowUpCheck.errors['Q_BLUE_CHAIRS__F_BLUE_CHAIRS_QTY']);

  const zeroQtyDraft: ScreeningDraftMap = {
    Q_BLUE_CHAIRS: { answer: 'Ya', followUps: { F_BLUE_CHAIRS_QTY: '0' } },
  };
  const minQtyCheck = validateScreeningResponses(dewanQuestions, zeroQtyDraft);
  assert.equal(minQtyCheck.valid, false, 'Follow-up min=1 rejects 0');

  const validYesDraft: ScreeningDraftMap = {
    Q_BLUE_CHAIRS: { answer: 'Ya', followUps: { F_BLUE_CHAIRS_QTY: '180' } },
  };
  assert.equal(validateScreeningResponses(dewanQuestions, validYesDraft).valid, true);
  const savedYesResponses = buildBookingScreeningResponses(dewanQuestions, validYesDraft);
  assert.equal(savedYesResponses.length, 1);
  assert.equal(savedYesResponses[0].answer, 'Ya');
  assert.equal(savedYesResponses[0].followUps?.[0]?.value, '180');
  console.log('✔ Scenario B PASSED: Screening YES shows follow-up, enforces mandatory validation, and saves answers.');

  // -------------------------------------------------------------------------
  // Scenario C: Screening NO -> follow-up hidden & ignored
  // -------------------------------------------------------------------------
  const visibleNo = getVisibleFollowUps(dewanQuestions[0], 'Tidak');
  assert.equal(visibleNo.length, 0, 'NO hides conditional follow-up field');

  // Even if stale draft value remains from toggling Ya -> Tidak, hidden follow-up is ignored and not saved
  const staleNoDraft: ScreeningDraftMap = {
    Q_BLUE_CHAIRS: { answer: 'Tidak', followUps: { F_BLUE_CHAIRS_QTY: '180' } },
  };
  assert.equal(validateScreeningResponses(dewanQuestions, staleNoDraft).valid, true);
  const savedNoResponses = buildBookingScreeningResponses(dewanQuestions, staleNoDraft);
  assert.equal(savedNoResponses.length, 1);
  assert.equal(savedNoResponses[0].answer, 'Tidak');
  assert.equal(savedNoResponses[0].followUps, undefined, 'Hidden follow-up must NOT be saved');
  console.log('✔ Scenario C PASSED: Screening NO hides follow-up and allows saving cleanly.');

  // -------------------------------------------------------------------------
  // Scenario D: PIC Communication Triggered -> Valid wa.me URL + encoded info
  // -------------------------------------------------------------------------
  assert.equal(normalizeWhatsappNumber('014-5313 756'), '60145313756');
  const picTriggered = buildPicCommunicationInfo(
    {
      id: 'BK-2026-9901',
      roomId: 'DEWAN_BESAR',
      roomName: 'Dewan Besar (Dewan Utama)',
      date: '2026-09-15',
      startTime: '14:30',
      endTime: '17:30',
      applicantName: 'Pn. Tahira Mohamed',
      applicantPhone: '012-9876543',
      department: 'Jabatan Perdagangan',
      title: 'Seminar Keusahawanan (DEWAN BESAR)',
      purposeCategory: 'Taklimat / Program',
      paxCount: 250,
    },
    dewanCfg,
    savedYesResponses
  );
  assert.ok(picTriggered, 'PIC communication must trigger when answer is Ya');
  assert.equal(picTriggered.required, true);
  assert.ok(picTriggered.whatsappUrl.startsWith('https://wa.me/60145313756?text='), 'Valid wa.me URL');
  const decodedMsg = decodeURIComponent(picTriggered.whatsappUrl.split('?text=')[1]);
  assert.ok(decodedMsg.includes('BK-2026-9901'), 'Prefilled message includes Booking ID');
  assert.ok(decodedMsg.includes('Dewan Besar'), 'Prefilled message includes room name');
  assert.ok(decodedMsg.includes('Pn. Tahira Mohamed'), 'Prefilled message includes applicant');
  assert.ok(decodedMsg.includes('Ya'), 'Prefilled message includes screening answer');
  assert.ok(decodedMsg.includes('180'), 'Prefilled message includes follow-up quantity');

  // Also test PIC-only room without screening (ALWAYS_ON_BOOKING + custom template)
  const bk05Cfg = getRoomScreeningConfig('BK05', configs);
  const bk05Pic = buildPicCommunicationInfo(
    {
      id: 'BK-2026-9902',
      roomId: 'BK05',
      roomName: 'BK05',
      date: '2026-09-16',
      startTime: '08:30',
      endTime: '10:30',
      applicantName: 'En. Hafiz',
      title: 'Kelas (BK05)',
    },
    bk05Cfg,
    []
  );
  assert.ok(bk05Pic, 'PIC-only room without screening triggers ALWAYS_ON_BOOKING');
  assert.equal(bk05Pic.picWhatsapp, '60123456789');
  assert.equal(
    bk05Pic.prefilledMessage,
    'Makluman BK-2026-9902 untuk BK05 pada 2026-09-16 (08:30 - 10:30) oleh En. Hafiz.'
  );
  console.log('✔ Scenario D PASSED: PIC WhatsApp trigger, normalization, custom template, and URL encoding verified.');

  // -------------------------------------------------------------------------
  // Scenario E: PIC Communication Condition NOT Met -> omitted, booking saves
  // -------------------------------------------------------------------------
  assert.equal(
    evaluatePicCommunicationRequired(dewanCfg, savedNoResponses),
    false,
    'Condition NOT met when user answers Tidak'
  );
  const picNotTriggered = buildPicCommunicationInfo(
    {
      id: 'BK-2026-9903',
      roomId: 'DEWAN_BESAR',
      roomName: 'Dewan Besar (Dewan Utama)',
      date: '2026-09-15',
      startTime: '08:30',
      endTime: '10:30',
      applicantName: 'Pn. Tahira Mohamed',
      title: 'Taklimat',
    },
    dewanCfg,
    savedNoResponses
  );
  assert.equal(picNotTriggered, undefined, 'WhatsApp PIC button omitted when condition is not met');

  // Screening enabled + PIC disabled room (MAKMAL_ALFA)
  const labCfg = getActiveRoomScreeningConfig('MAKMAL_ALFA', configs);
  const labQuestions = getActiveScreeningQuestions(labCfg);
  const labDraft: ScreeningDraftMap = {
    Q_SOFTWARE: { answer: 'Lain-lain', followUps: { F_SOFTWARE_OTHER: 'Android Studio 2025' } },
    Q_PC_COUNT: { answer: '30', followUps: {} },
    Q_TECH_NOTE: { answer: 'Perlu akses internet', followUps: {} },
  };
  assert.equal(validateScreeningResponses(labQuestions, labDraft).valid, true);
  const labResponses = buildBookingScreeningResponses(labQuestions, labDraft);
  assert.equal(labResponses.length, 3);
  assert.equal(
    buildPicCommunicationInfo(
      {
        id: 'BK-2026-9904',
        roomId: 'MAKMAL_ALFA',
        roomName: 'LAB ALFA',
        date: '2026-09-17',
        startTime: '10:30',
        endTime: '12:30',
        applicantName: 'En. Faris',
        title: 'Bengkel',
      },
      labCfg,
      labResponses
    ),
    undefined,
    'Screening-only room without PIC does NOT emit PIC communication info'
  );
  console.log('✔ Scenario E PASSED: PIC omitted when condition not met or PIC disabled; booking still saves.');

  // -------------------------------------------------------------------------
  // Scenario F: Multi-room config isolation & historical snapshot immutability
  // -------------------------------------------------------------------------
  assert.equal(getActiveScreeningQuestions(getActiveRoomScreeningConfig('DEWAN_BESAR', configs))[0].id, 'Q_BLUE_CHAIRS');
  assert.equal(getActiveScreeningQuestions(getActiveRoomScreeningConfig('MAKMAL_ALFA', configs))[0].id, 'Q_SOFTWARE');
  assert.equal(getActiveRoomScreeningConfig('BK05', configs), null);

  const savedHistoricalBooking: AdHocBooking = {
    id: 'BK-2026-HIST-1',
    roomId: 'DEWAN_BESAR',
    roomName: 'Dewan Besar (Dewan Utama)',
    date: '2026-09-15',
    startTime: '14:30',
    endTime: '17:30',
    applicantName: 'Pn. Tahira Mohamed',
    applicantRole: 'Pensyarah',
    department: 'Jabatan Perdagangan',
    purposeCategory: 'Taklimat',
    title: 'Taklimat',
    paxCount: 200,
    status: 'CONFIRMED',
    createdAt: '2026-09-01T08:00:00.000Z',
    screeningResponses: savedYesResponses,
    picCommunication: picTriggered,
  };
  // Admin modifies DEWAN_BESAR config later -> existing saved booking retains its own snapshot
  configs[0].questions[0].prompt = 'Soalan Baharu Selepas Kemaskini';
  assert.equal(
    savedHistoricalBooking.screeningResponses?.[0].questionPrompt,
    'Adakah tempahan ini memerlukan penggunaan kerusi biru?',
    'Historical booking keeps original question text snapshot'
  );
  console.log('✔ Scenario F PASSED: Multi-room isolation and historical booking snapshot immutability verified.');

  // -------------------------------------------------------------------------
  // Scenario G: Single-day & multi-day compatibility + Firestore sanitization + admin config validation
  // -------------------------------------------------------------------------
  const multiDayPic = buildPicCommunicationInfo(
    {
      id: 'BK-2026-SERIES-D1',
      roomId: 'DEWAN_BESAR',
      roomName: 'Dewan Besar (Dewan Utama)',
      date: '2026-10-11',
      startTime: '16:00',
      endTime: '23:00',
      applicantName: 'En. Zaki',
      title: 'Program 3 Hari',
      totalSeriesDays: 3,
      seriesDates: ['2026-10-11', '2026-10-12', '2026-10-13'],
    },
    dewanCfg,
    savedYesResponses
  );
  assert.ok(multiDayPic?.prefilledMessage.includes('2026-10-11 hingga 2026-10-13 (3 hari)'));

  const dewanRoom = INITIAL_ROOMS.find((r) => r.id === 'DEWAN_BESAR')!;
  const availCheck = checkRoomAvailability(dewanRoom, '2026-10-11', '16:00', '23:00', [], [savedHistoricalBooking], []);
  assert.equal(availCheck.status, 'AVAILABLE', 'Availability engine unaffected by screening fields');

  const waShareMsg = formatWhatsAppMessage(savedHistoricalBooking);
  assert.ok(waShareMsg.includes('Saringan Keperluan') && waShareMsg.includes('180'));

  const sanitizedCfg = sanitizeForFirestore(sanitizeRoomRequirementConfig(configs[1]));
  assert.equal(JSON.stringify(sanitizedCfg).includes('undefined'), false);

  assert.equal(validateRoomRequirementConfig(configs[1]).valid, true);
  assert.equal(
    validateRoomRequirementConfig({
      roomId: 'BK01',
      screeningEnabled: false,
      questions: [],
      picCommunication: {
        enabled: true,
        picName: 'Admin',
        picWhatsapp: '0123456789',
        triggerMode: 'SPECIFIC_ANSWER',
      },
      updatedAt: '2026-06-01T00:00:00.000Z',
    }).valid,
    false,
    'Rejects SPECIFIC_ANSWER PIC trigger when screening is disabled'
  );
  console.log('✔ Scenario G PASSED: Multi-day range, availability regression, Firestore sanitization, and admin validation verified.');

  // -------------------------------------------------------------------------
  // Scenario H: Gate defect fixes (sync_failed guard, sync freshness, phone edge cases)
  // -------------------------------------------------------------------------
  assert.equal(normalizeWhatsappNumber('+60 014-5313756'), '60145313756');
  assert.equal(normalizeWhatsappNumber('00600145313756'), '60145313756');
  assert.equal(
    validateRoomRequirementConfig({
      roomId: 'BK02',
      screeningEnabled: false,
      questions: [],
      picCommunication: {
        enabled: true,
        picName: 'PIC',
        picWhatsapp: '601234567890123456',
        triggerMode: 'ALWAYS_ON_BOOKING',
      },
      updatedAt: '2026-06-01T00:00:00.000Z',
    }).valid,
    false,
    'Rejects >15-digit E.164 WhatsApp numbers'
  );

  assert.equal(
    shouldShowPicWhatsappAction({
      status: 'CONFIRMED',
      syncStatus: 'synced',
      picCommunication: picTriggered,
    }),
    true
  );
  assert.equal(
    shouldShowPicWhatsappAction({
      status: 'PENDING',
      syncStatus: 'sync_failed',
      picCommunication: picTriggered,
    }),
    false,
    'Failed booking submissions (sync_failed) must NEVER trigger PIC WhatsApp action'
  );
  assert.equal(
    shouldShowPicWhatsappAction({
      status: 'REJECTED',
      syncStatus: 'synced',
      picCommunication: picTriggered,
    }),
    false,
    'Rejected bookings must NEVER trigger PIC WhatsApp action'
  );
  assert.equal(
    shouldShowPicWhatsappAction({
      status: 'CANCELLED',
      syncStatus: 'synced',
      picCommunication: picTriggered,
    }),
    false,
    'Cancelled bookings must NEVER trigger PIC WhatsApp action'
  );

  const staleCloudCfg: RoomRequirementConfig = {
    ...dewanCfg!,
    updatedAt: '2026-06-01T08:00:00.000Z',
  };
  const newerOfflineCfg: RoomRequirementConfig = {
    ...dewanCfg!,
    updatedAt: '2026-06-02T09:00:00.000Z',
  };
  assert.equal(
    resolveRoomScreeningSyncDecision({
      cloudConfigs: [staleCloudCfg],
      cloudDocUpdatedAtMs: Date.parse('2026-06-01T08:00:00.000Z'),
      localConfigs: [newerOfflineCfg],
      hasPendingLocalSync: true,
    }).source,
    'local',
    'Newer unsynced local config is not overwritten by stale cloud snapshot'
  );
  assert.equal(
    resolveRoomScreeningSyncDecision({
      cloudConfigs: [staleCloudCfg],
      cloudDocUpdatedAtMs: Date.parse('2026-06-03T10:00:00.000Z'),
      localConfigs: [newerOfflineCfg],
      hasPendingLocalSync: true,
    }).source,
    'cloud',
    'Newer cloud snapshot takes precedence over older local config'
  );
  assert.equal(
    resolveRoomScreeningSyncDecision({
      cloudConfigs: [],
      localConfigs: [newerOfflineCfg],
      hasPendingLocalSync: false,
    }).source,
    'cloud',
    'Authoritative cloud deletion/reset applies when no pending local offline sync exists'
  );
  console.log('✔ Scenario H PASSED: Gate verification guards (failed-submission block, sync freshness, E.164 bounds) verified.\n');

  console.log('========================================================================');
  console.log('ALL ROOM SCREENING & PIC COMMUNICATION TESTS PASSED SUCCESSFULLY!');
  console.log('========================================================================');
}

runRoomScreeningTests();
