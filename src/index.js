(() => {
  // BỘ QUYỀN TỐI ĐA TRÊN CÁC DỊCH VỤ ĐỘC LẬP CỦA E5 DEVELOPER + DATAVERSE
  // Tuyệt đối không đụng OneDrive, SharePoint, OneNote hay Planner
  var DATAVERSE_ROOT = "https://orgad67f248.crm5.dynamics.com"; // <-- THAY BẰNG URL DATAVERSE CỦA BẠN
  var MAX_DV_RECORDS = 50; // Tự động xóa bản ghi cũ nếu vượt quá 50 dòng

  var MS_SCOPE = [
    "offline_access",
    "User.Read",
    "User.ReadBasic.All",
    "People.Read",
    "Organization.Read.All",
    "Application.Read.All",
    "Directory.Read.All",
    "Mail.ReadWrite",
    "MailboxSettings.Read",
    "Contacts.ReadWrite",
    "Calendars.ReadWrite",
    "Tasks.ReadWrite",
    "Team.ReadBasic.All",
    "Channel.ReadBasic.All",
    "Chat.Read",
    "SecurityEvents.Read.All",
    "DeviceManagementManagedDevices.Read.All",
    "Reports.Read.All",
    `${DATAVERSE_ROOT}/user_impersonation`
  ].join(" ");

  var MS_GRAPH_ROOT = "https://graph.microsoft.com";
  var MS_GRAPH_VER = "1.0";

  addEventListener("fetch", (event) => {
    event.respondWith(handleRequest(event.request).catch((err) => new Response(err.stack, { status: 500 })));
  });

  addEventListener("scheduled", (event) => {
    event.waitUntil(handleScheduled(event));
  });

  async function handleRequest(request) {
    if (typeof MS_CLIENT_ID === "undefined" || typeof MS_CLIENT_SECRET === "undefined" || typeof MS_REDIRECT_URI === "undefined") {
      return createHTMLResponse(`<div class="alert alert-danger">Missing MS_CLIENT_ID, MS_CLIENT_SECRET or MS_REDIRECT_URI</div>`, 500);
    }
    const { pathname } = new URL(request.url);

    if (typeof CRON_PATH !== "undefined" && pathname.startsWith(CRON_PATH)) {
      const report = await buildFullReport("MANUAL RUN", randomInt(4, 7));
      await sendMessage(report);
      return new Response("Cron executed");
    }

    if (pathname.startsWith("/login")) return handleLogin(request);
    if (pathname.startsWith("/callback")) return handleCallback(request);
    if (await Token.get("refresh_token") !== null) return fetch("https://welcome.developers.workers.dev");

    return createHTMLResponse(`<a class="w-50 btn btn-lg btn-primary btn-block" href="/login" role="button">Authorize</a>`);
  }

  async function handleScheduled(event) {
    const report = await buildFullReport("AUTO CRON", randomInt(4, 7));
    await sendMessage(report);
  }

  // ==========================================
  // TẠO BÁO CÁO TELEGRAM HTML ĐẸP & LẤY HẠN APP
  // ==========================================

  async function buildFullReport(modeLabel, apiCount) {
    const accessToken = await getAccessToken();
    if (!accessToken) {
      return `⚠️ <b>M365 E5 DEV RENEW — ${modeLabel}</b>\n❌ <i>Chưa đăng nhập hoặc Refresh Token đã hết hạn. Vui lòng truy cập Worker/login để Authorize lại.</i>`;
    }

    const appSummary = await getAppAndTenantMetadata(accessToken);
    const logs = await runDiversifiedApis(accessToken, apiCount);
    const vnTime = new Date(Date.now() + 7 * 3600 * 1000).toISOString().replace("T", " ").substring(0, 19);

    return [
      `🛡️ <b>M365 E5 DEV KEEPER</b>  <code>[${modeLabel}]</code>`,
      `🕒 <i>${vnTime} (GMT+7)</i>`,
      `━━━━━━━━━━━━━━━━━━━━`,
      appSummary,
      `━━━━━━━━━━━━━━━━━━━━`,
      `⚡ <b>Nhật ký gọi API (${apiCount} tác vụ):</b>`,
      logs.join("\n")
    ].join("\n");
  }

  async function getAppAndTenantMetadata(accessToken) {
    try {
      const [appRes, orgRes, skuRes] = await Promise.all([
        rawGraphFetch(accessToken, "GET", `/applications?$filter=appId eq '${MS_CLIENT_ID}'&$select=displayName,appId,createdDateTime,passwordCredentials`),
        rawGraphFetch(accessToken, "GET", "/organization?$select=displayName,createdDateTime"),
        rawGraphFetch(accessToken, "GET", "/subscribedSkus?$select=skuPartNumber,capabilityStatus,prepaidUnits")
      ]);

      let lines = [];

      if (appRes && appRes.ok) {
        const appData = await appRes.json();
        const app = appData.value && appData.value[0];
        if (app) {
          const appCreated = formatDateVN(app.createdDateTime);
          lines.push(`📱 <b>App:</b> ${escapeHtml(app.displayName)}`);
          lines.push(`📅 <b>Ngày tạo App:</b> <code>${appCreated}</code>`);

          const secrets = (app.passwordCredentials || []).sort((a, b) => new Date(b.endDateTime) - new Date(a.endDateTime));
          if (secrets.length > 0) {
            const latestSecret = secrets[0];
            const expireDateStr = formatDateVN(latestSecret.endDateTime);
            const daysLeft = Math.ceil((new Date(latestSecret.endDateTime) - Date.now()) / 86400000);
            const warnIcon = daysLeft <= 14 ? "🚨" : "🔑";
            lines.push(`${warnIcon} <b>Hạn Secret:</b> <code>${expireDateStr}</code> (còn <b>${daysLeft}</b> ngày)`);
          } else {
            lines.push(`🔑 <b>Hạn Secret:</b> <i>Không tìm thấy Secret</i>`);
          }
        }
      }

      if (orgRes && orgRes.ok) {
        const orgData = await orgRes.json();
        const org = orgData.value && orgData.value[0];
        if (org) {
          lines.push(`🏢 <b>Tenant:</b> ${escapeHtml(org.displayName)} (Tạo: <code>${formatDateVN(org.createdDateTime)}</code>)`);
        }
      }

      if (skuRes && skuRes.ok) {
        const skuData = await skuRes.json();
        const e5Sku = (skuData.value || []).find((s) => s.skuPartNumber && s.skuPartNumber.includes("DEVELOPER"));
        if (e5Sku) {
          const totalSeats = e5Sku.prepaidUnits ? e5Sku.prepaidUnits.enabled : 25;
          lines.push(`📦 <b>Gói E5:</b> <code>${e5Sku.capabilityStatus}</code> (${totalSeats} licenses)`);
        }
      }

      return lines.length > 0 ? lines.join("\n") : "ℹ️ <i>Không đọc được metadata App/Tenant</i>";
    } catch (e) {
      return `⚠️ <i>Lỗi đọc thông tin App: ${escapeHtml(e.message)}</i>`;
    }
  }

  // ==========================================
  // 33 KỊCH BẢN ĐA DỊCH VỤ + DATAVERSE
  // ==========================================

  async function runDiversifiedApis(accessToken, count) {
    const graphPool = [
      // 1. Entra ID & Directory (8 kịch bản)
      () => simpleCall(accessToken, "GET", "/me", "Entra: Profile cá nhân"),
      () => simpleCall(accessToken, "GET", "/me/memberOf?$top=5&$select=id,displayName", "Entra: Nhóm & Vai trò tham gia"),
      () => simpleCall(accessToken, "GET", "/me/registeredDevices?$select=id,displayName", "Entra: Thiết bị đã đăng ký"),
      () => simpleCall(accessToken, "GET", "/me/appRoleAssignments", "Entra: Phân quyền ứng dụng"),
      () => simpleCall(accessToken, "GET", "/me/people?$top=5", "Entra: Danh sách People"),
      () => simpleCall(accessToken, "GET", "/users?$top=5&$select=id,displayName", "Entra: Danh sách Users"),
      () => simpleCall(accessToken, "GET", "/applications?$top=5&$select=id,displayName", "Entra: App Registrations"),
      () => simpleCall(accessToken, "GET", "/directoryRoles", "Entra: Vai trò quản trị"),

      // 2. Exchange Online & Contacts (9 kịch bản)
      () => simpleCall(accessToken, "GET", "/me/mailFolders", "Mail: Danh sách thư mục"),
      () => simpleCall(accessToken, "GET", "/me/mailFolders/inbox/messageRules", "Mail: Inbox Rules"),
      () => simpleCall(accessToken, "GET", "/me/inferenceClassification/overrides", "Mail: Focused Inbox Rules"),
      () => simpleCall(accessToken, "GET", "/me/mailboxSettings", "Mail: Cấu hình Mailbox"),
      () => simpleCall(accessToken, "GET", "/me/outlook/masterCategories", "Outlook: Categories"),
      () => simpleCall(accessToken, "GET", "/me/contacts?$top=5&$select=id,displayName", "Contacts: Đọc danh bạ"),
      () => mailLifecycleTest(accessToken),
      () => contactLifecycleTest(accessToken),
      () => categoryLifecycleTest(accessToken),

      // 3. Calendar & Free/Busy Schedule (4 kịch bản)
      () => simpleCall(accessToken, "GET", "/me/calendars", "Calendar: Danh sách Lịch"),
      () => simpleCall(accessToken, "GET", "/me/events?$top=5&$select=id,subject", "Calendar: Sự kiện sắp tới"),
      () => calendarScheduleCheck(accessToken),
      () => calendarLifecycleTest(accessToken),

      // 4. Microsoft To Do (2 kịch bản)
      () => simpleCall(accessToken, "GET", "/me/todo/lists", "ToDo: Danh sách tác vụ"),
      () => todoLifecycleTest(accessToken),

      // 5. Microsoft Teams (4 kịch bản)
      () => simpleCall(accessToken, "GET", "/me/joinedTeams", "Teams: Nhóm đã tham gia"),
      () => simpleCall(accessToken, "GET", "/me/chats?$top=5", "Teams: Danh sách Chats"),
      () => teamsChannelActivityTest(accessToken),
      () => teamsChatReadTest(accessToken),

      // 6. Security & Defender (2 kịch bản)
      () => simpleCall(accessToken, "GET", "/security/secureScores?$top=1", "Security: Điểm bảo mật"),
      () => simpleCall(accessToken, "GET", "/security/alerts?$top=5", "Security: Cảnh báo bảo mật"),

      // 7. Intune & Usage Reports (3 kịch bản)
      () => simpleCall(accessToken, "GET", "/me/managedDevices", "Intune: Thiết bị quản lý"),
      () => simpleCall(accessToken, "GET", "/reports/getEmailActivityUserDetail(period='D7')", "Reports: Thống kê Mail 7d"),
      () => simpleCall(accessToken, "GET", "/reports/getTeamsUserActivityUserDetail(period='D7')", "Reports: Thống kê Teams 7d")
    ];

    for (let i = graphPool.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [graphPool[i], graphPool[j]] = [graphPool[j], graphPool[i]];
    }

    const selected = [dataverseTelemetrySync, ...graphPool.slice(0, Math.max(1, count - 1))];
    const logs = [];

    for (let i = 0; i < selected.length; i++) {
      const result = await selected[i]();
      logs.push(result);
      if (i < selected.length - 1) {
        await sleep(randomInt(900, 2200));
      }
    }
    return logs;
  }

  // ==========================================
  // KỊCH BẢN 33: DATAVERSE WEB API (GHI + ĐỌC + XOAY VÒNG DỌN RÁC)
  // ==========================================

  async function dataverseTelemetrySync() {
    try {
      const dvToken = await getDataverseToken();
      if (!dvToken) {
        return `⚠️ <b>Dataverse:</b> Chưa có quyền hoặc cần Authorize lại (<code>401</code>)`;
      }

      const headers = {
        "Authorization": "Bearer " + dvToken,
        "Content-Type": "application/json",
        "Accept": "application/json",
        "OData-MaxVersion": "4.0",
        "OData-Version": "4.0"
      };

      const createRes = await retryFetch(`${DATAVERSE_ROOT}/api/data/v9.2/new_devactivitylogs`, {
        method: "POST",
        headers,
        body: JSON.stringify({
          new_activityname: `Worker Cron Sync ${randomString(4)}`,
          new_metricvalue: randomInt(85, 100)
        })
      });

      if (!createRes || !createRes.ok) {
        const code = createRes ? createRes.status : "ERR";
        if (code === 401) await Token.delete("dv_access_token");
        return `❌ <b>Dataverse:</b> Ghi bản ghi lỗi (<code>${code}</code>)`;
      }

      const readRes = await retryFetch(`${DATAVERSE_ROOT}/api/data/v9.2/new_devactivitylogs?$select=new_devactivitylogid,new_activityname&$orderby=createdon desc&$top=${MAX_DV_RECORDS + 5}`, {
        method: "GET",
        headers
      });

      let pruneNote = "";
      if (readRes && readRes.ok) {
        const data = await readRes.json();
        const rows = data.value || [];
        if (rows.length > MAX_DV_RECORDS) {
          const oldRows = rows.slice(MAX_DV_RECORDS);
          for (const old of oldRows) {
            if (old.new_devactivitylogid) {
              await retryFetch(`${DATAVERSE_ROOT}/api/data/v9.2/new_devactivitylogs(${old.new_devactivitylogid})`, {
                method: "DELETE",
                headers
              });
            }
          }
          pruneNote = ` + Dọn ${oldRows.length} cũ`;
        }
      }

      const readStatus = readRes ? readRes.status : "ERR";
      return `✅ <b>Dataverse:</b> Ghi & Đọc telemetry${pruneNote} (<code>${createRes.status}/${readStatus}</code>)`;
    } catch (e) {
      return `❌ <b>Dataverse:</b> Lỗi thực thi (<code>${escapeHtml(e.message || "ERR")}</code>)`;
    }
  }

  // ==========================================
  // CÁC KỊCH BẢN CRUD & TƯƠNG TÁC SÂU (TẠO -> SỬA -> XÓA SẠCH)
  // ==========================================

  async function mailLifecycleTest(accessToken) {
    const createRes = await rawGraphFetch(accessToken, "POST", "/me/messages", {
      subject: `API Dev Check ${randomString(5)}`,
      body: { contentType: "Text", content: "Automated Graph API verification." },
      toRecipients: [{ emailAddress: { address: "dev-test@example.com" } }]
    });
    if (!createRes || !createRes.ok) return `❌ <b>Mail CRUD:</b> Tạo nháp lỗi (<code>${createRes ? createRes.status : "ERR"}</code>)`;
    const draft = await createRes.json();

    const delRes = await rawGraphFetch(accessToken, "DELETE", `/me/messages/${draft.id}`);
    return delRes && delRes.ok
      ? `✅ <b>Mail CRUD:</b> Tạo & Xóa nháp (<code>201/204</code>)`
      : `⚠️ <b>Mail CRUD:</b> Xóa lỗi (<code>${delRes ? delRes.status : "ERR"}</code>)`;
  }

  async function contactLifecycleTest(accessToken) {
    const createRes = await rawGraphFetch(accessToken, "POST", "/me/contacts", {
      givenName: "DevTest",
      surname: randomString(4),
      emailAddresses: [{ address: `dev_${randomString(4)}@example.com`, name: "Dev Test" }]
    });
    if (!createRes || !createRes.ok) return `❌ <b>Contacts CRUD:</b> Tạo lỗi (<code>${createRes ? createRes.status : "ERR"}</code>)`;
    const contact = await createRes.json();

    const delRes = await rawGraphFetch(accessToken, "DELETE", `/me/contacts/${contact.id}`);
    return delRes && delRes.ok
      ? `✅ <b>Contacts CRUD:</b> Tạo & Xóa danh bạ (<code>201/204</code>)`
      : `⚠️ <b>Contacts CRUD:</b> Xóa lỗi (<code>${delRes ? delRes.status : "ERR"}</code>)`;
  }

  async function categoryLifecycleTest(accessToken) {
    const createRes = await rawGraphFetch(accessToken, "POST", "/me/outlook/masterCategories", {
      displayName: `DevTag_${randomString(4)}`,
      color: "preset4"
    });
    if (!createRes || !createRes.ok) return `❌ <b>Outlook Category CRUD:</b> Tạo lỗi (<code>${createRes ? createRes.status : "ERR"}</code>)`;
    const cat = await createRes.json();

    const delRes = await rawGraphFetch(accessToken, "DELETE", `/me/outlook/masterCategories/${cat.id}`);
    return delRes && delRes.ok
      ? `✅ <b>Outlook Category CRUD:</b> Tạo & Xóa nhãn (<code>201/204</code>)`
      : `⚠️ <b>Outlook Category CRUD:</b> Xóa lỗi (<code>${delRes ? delRes.status : "ERR"}</code>)`;
  }

  async function calendarScheduleCheck(accessToken) {
    const meRes = await rawGraphFetch(accessToken, "GET", "/me?$select=mail,userPrincipalName");
    if (!meRes || !meRes.ok) return `❌ <b>Calendar Schedule:</b> Lỗi đọc email (<code>${meRes ? meRes.status : "ERR"}</code>)`;
    const me = await meRes.json();
    const targetMail = me.mail || me.userPrincipalName;

    const start = new Date(Date.now() + 3600000).toISOString().slice(0, 19);
    const end = new Date(Date.now() + 10800000).toISOString().slice(0, 19);

    const schedRes = await rawGraphFetch(accessToken, "POST", "/me/calendar/getSchedule", {
      schedules: [targetMail],
      startTime: { dateTime: start, timeZone: "UTC" },
      endTime: { dateTime: end, timeZone: "UTC" },
      availabilityViewInterval: 30
    });
    return schedRes && schedRes.ok
      ? `✅ <b>Calendar Schedule:</b> Kiểm tra khung giờ rảnh (<code>200</code>)`
      : `❌ <b>Calendar Schedule:</b> Lỗi kiểm tra lịch (<code>${schedRes ? schedRes.status : "ERR"}</code>)`;
  }

  async function calendarLifecycleTest(accessToken) {
    const start = new Date(Date.now() + 86400000).toISOString().slice(0, 19);
    const end = new Date(Date.now() + 90000000).toISOString().slice(0, 19);

    const createRes = await rawGraphFetch(accessToken, "POST", "/me/events", {
      subject: `Dev Sync ${randomString(4)}`,
      body: { contentType: "Text", content: "Graph API test event" },
      start: { dateTime: start, timeZone: "UTC" },
      end: { dateTime: end, timeZone: "UTC" }
    });
    if (!createRes || !createRes.ok) return `❌ <b>Calendar CRUD:</b> Tạo lỗi (<code>${createRes ? createRes.status : "ERR"}</code>)`;
    const event = await createRes.json();

    await rawGraphFetch(accessToken, "PATCH", `/me/events/${event.id}`, {
      subject: `Dev Sync Updated ${randomString(4)}`
    });

    const delRes = await rawGraphFetch(accessToken, "DELETE", `/me/events/${event.id}`);
    return delRes && delRes.ok
      ? `✅ <b>Calendar CRUD:</b> Tạo ➔ Sửa ➔ Xóa (<code>204</code>)`
      : `⚠️ <b>Calendar CRUD:</b> Xóa lỗi (<code>${delRes ? delRes.status : "ERR"}</code>)`;
  }

  async function todoLifecycleTest(accessToken) {
    const createListRes = await rawGraphFetch(accessToken, "POST", "/me/todo/lists", {
      displayName: `Dev Sprint ${randomString(4)}`
    });
    if (!createListRes || !createListRes.ok) return `❌ <b>ToDo CRUD:</b> Tạo list lỗi (<code>${createListRes ? createListRes.status : "ERR"}</code>)`;
    const list = await createListRes.json();

    await rawGraphFetch(accessToken, "POST", `/me/todo/lists/${list.id}/tasks`, {
      title: `Verify API endpoint ${randomString(4)}`
    });

    const delRes = await rawGraphFetch(accessToken, "DELETE", `/me/todo/lists/${list.id}`);
    return delRes && delRes.ok
      ? `✅ <b>ToDo CRUD:</b> Tạo List + Task & Xóa (<code>204</code>)`
      : `⚠️ <b>ToDo CRUD:</b> Xóa lỗi (<code>${delRes ? delRes.status : "ERR"}</code>)`;
  }

  async function teamsChannelActivityTest(accessToken) {
    const teamsRes = await rawGraphFetch(accessToken, "GET", "/me/joinedTeams?$select=id,displayName");
    if (!teamsRes || !teamsRes.ok) return `❌ <b>Teams Channels:</b> Lỗi đọc nhóm (<code>${teamsRes ? teamsRes.status : "ERR"}</code>)`;
    const teamsData = await teamsRes.json();
    const team = teamsData.value && teamsData.value[0];
    if (!team) return `ℹ️ <b>Teams Channels:</b> Chưa có nhóm nào`;

    const chRes = await rawGraphFetch(accessToken, "GET", `/teams/${team.id}/channels?$select=id,displayName`);
    return chRes && chRes.ok
      ? `✅ <b>Teams Channels:</b> Đọc kênh của ${escapeHtml(team.displayName)} (<code>200</code>)`
      : `❌ <b>Teams Channels:</b> Lỗi đọc kênh (<code>${chRes ? chRes.status : "ERR"}</code>)`;
  }

  async function teamsChatReadTest(accessToken) {
    const chatsRes = await rawGraphFetch(accessToken, "GET", "/me/chats?$top=1&$select=id");
    if (!chatsRes || !chatsRes.ok) return `❌ <b>Teams Chat Msg:</b> Lỗi đọc chat (<code>${chatsRes ? chatsRes.status : "ERR"}</code>)`;
    const chatsData = await chatsRes.json();
    const chat = chatsData.value && chatsData.value[0];
    if (!chat) return `ℹ️ <b>Teams Chat Msg:</b> Chưa có hội thoại`;

    const msgRes = await rawGraphFetch(accessToken, "GET", `/me/chats/${chat.id}/messages?$top=5`);
    return msgRes && msgRes.ok
      ? `✅ <b>Teams Chat Msg:</b> Đọc tin nhắn gần nhất (<code>200</code>)`
      : `❌ <b>Teams Chat Msg:</b> Lỗi đọc tin nhắn (<code>${msgRes ? msgRes.status : "ERR"}</code>)`;
  }

  // ==========================================
  // HÀM GỌI GRAPH API CHUẨN (CÓ XỬ LÝ RETRY-AFTER)
  // ==========================================

  async function simpleCall(accessToken, method, endpoint, label) {
    try {
      const response = await rawGraphFetch(accessToken, method, endpoint);
      const icon = response && response.ok ? "✅" : "❌";
      return `${icon} ${escapeHtml(label)} (<code>${response ? response.status : "ERR"}</code>)`;
    } catch (e) {
      return `❌ ${escapeHtml(label)} (<code>ERR</code>)`;
    }
  }

  async function rawGraphFetch(accessToken, method, endpoint, bodyData = null) {
    const url = `${MS_GRAPH_ROOT}/v${MS_GRAPH_VER}${endpoint}`;
    const options = {
      method,
      headers: {
        "Authorization": "Bearer " + accessToken,
        "Content-Type": "application/json"
      }
    };
    if (bodyData) options.body = JSON.stringify(bodyData);

    const response = await retryFetch(url, options);
    if (response && response.status === 401) {
      await Token.delete("access_token");
    }
    return response;
  }

  // ==========================================
  // XÁC THỰC OAUTH & QUẢN LÝ TOKEN KV (GRAPH + DATAVERSE)
  // ==========================================

  async function handleLogin(request) {
    const url = new URL("https://login.microsoftonline.com/common/oauth2/v2.0/authorize");
    url.searchParams.append("client_id", MS_CLIENT_ID);
    url.searchParams.append("redirect_uri", MS_REDIRECT_URI);
    url.searchParams.append("scope", MS_SCOPE);
    url.searchParams.append("response_type", "code");
    url.searchParams.append("prompt", "consent");
    return Response.redirect(url.href);
  }

  async function handleCallback(request) {
    const graphScopeOnly = MS_SCOPE.split(" ").filter((s) => !s.startsWith("https://")).join(" ");
    const response = await retryFetch("https://login.microsoftonline.com/common/oauth2/v2.0/token", {
      method: "post",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        "client_id": MS_CLIENT_ID,
        "client_secret": MS_CLIENT_SECRET,
        "redirect_uri": MS_REDIRECT_URI,
        "scope": graphScopeOnly,
        "code": new URL(request.url).searchParams.get("code"),
        "grant_type": "authorization_code"
      })
    });
    try {
      const responseJson = await response.json();
      if (!response || response.status !== 200) {
        return createHTMLResponse(`<div class="alert alert-danger">Error: ${responseJson ? responseJson["error_description"] : "Token error"}</div>`, response ? response.status : 500);
      }

      let userInfo;
      await Promise.all([
        Token.put("access_token", responseJson["access_token"], { expirationTtl: responseJson["expires_in"] }),
        Token.put("refresh_token", responseJson["refresh_token"]),
        Token.delete("dv_access_token"),
        getUserInfo(responseJson["access_token"]).then((resp) => { userInfo = resp; })
      ]);
      return createHTMLResponse(`<div class="alert alert-success">Successfully logged in as ${userInfo["displayName"]} (Graph + Dataverse ready)</div>`);
    } catch (e) {
      return createHTMLResponse(`<div class="alert alert-danger">${e.message}</div>`, 500);
    }
  }

  async function getAccessToken() {
    const accessToken = await Token.get("access_token");
    if (accessToken !== null) return accessToken;

    const refreshToken = await Token.get("refresh_token");
    if (refreshToken === null) return null;

    const graphScopeOnly = MS_SCOPE.split(" ").filter((s) => !s.startsWith("https://")).join(" ");
    const response = await retryFetch("https://login.microsoftonline.com/common/oauth2/v2.0/token", {
      method: "post",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        "client_id": MS_CLIENT_ID,
        "client_secret": MS_CLIENT_SECRET,
        "redirect_uri": MS_REDIRECT_URI,
        "scope": graphScopeOnly,
        "grant_type": "refresh_token",
        "refresh_token": refreshToken
      })
    });
    if (!response || response.status !== 200) return null;

    const responseJson = await response.json();
    await Promise.all([
      Token.put("access_token", responseJson["access_token"], { expirationTtl: responseJson["expires_in"] }),
      Token.put("refresh_token", responseJson["refresh_token"])
    ]);
    return responseJson["access_token"];
  }

  async function getDataverseToken() {
    const dvToken = await Token.get("dv_access_token");
    if (dvToken !== null) return dvToken;

    const refreshToken = await Token.get("refresh_token");
    if (refreshToken === null) return null;

    const response = await retryFetch("https://login.microsoftonline.com/common/oauth2/v2.0/token", {
      method: "post",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        "client_id": MS_CLIENT_ID,
        "client_secret": MS_CLIENT_SECRET,
        "redirect_uri": MS_REDIRECT_URI,
        "scope": `${DATAVERSE_ROOT}/user_impersonation offline_access`,
        "grant_type": "refresh_token",
        "refresh_token": refreshToken
      })
    });
    if (!response || response.status !== 200) return null;

    const responseJson = await response.json();
    const tasks = [
      Token.put("dv_access_token", responseJson["access_token"], { expirationTtl: responseJson["expires_in"] })
    ];
    if (responseJson["refresh_token"]) {
      tasks.push(Token.put("refresh_token", responseJson["refresh_token"]));
    }
    await Promise.all(tasks);
    return responseJson["access_token"];
  }

  async function getUserInfo(accessToken) {
    const response = await retryFetch("https://graph.microsoft.com/v1.0/me", {
      headers: { "Authorization": "Bearer " + accessToken }
    });
    return response && response.status === 200 ? await response.json() : null;
  }

  // ==========================================
  // TIỆN ÍCH TELEGRAM HTML, FORMAT DATE & RETRY
  // ==========================================

  async function sendMessage(message) {
    if (typeof TGBOT_TOKEN === "undefined" || typeof TGBOT_CHAT_ID === "undefined") return console.log(message);
    const targets = String(TGBOT_CHAT_ID).split(",").map((item) => item.trim()).filter(Boolean);
    for (const target of targets) {
      const [rawChatId, rawTopicId] = target.split(":");
      const payload = {
        chat_id: rawChatId.trim(),
        text: message,
        parse_mode: "HTML",
        disable_web_page_preview: true
      };
      if (rawTopicId) payload.message_thread_id = Number(rawTopicId);
      await retryFetch(`https://api.telegram.org/bot${TGBOT_TOKEN}/sendMessage`, {
        method: "post",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload)
      });
    }
  }

  function formatDateVN(isoString) {
    if (!isoString) return "N/A";
    const d = new Date(new Date(isoString).getTime() + 7 * 3600 * 1000);
    const day = String(d.getUTCDate()).padStart(2, "0");
    const month = String(d.getUTCMonth() + 1).padStart(2, "0");
    const year = d.getUTCFullYear();
    return `${day}/${month}/${year}`;
  }

  function escapeHtml(str) {
    return String(str).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  }

  function randomString(length) { return Math.random().toString(36).substring(2, 2 + length); }
  function randomInt(min, max) { return Math.floor(Math.random() * (max - min) + min); }
  function sleep(ms) { return new Promise((resolve) => setTimeout(resolve, ms)); }

  async function retryFetch(url, options, times = 2, delay = 1000) {
    for (let i = 0; i < times; i++) {
      try {
        const res = await fetch(url, options);
        if (res.status === 429 && i < times - 1) {
          const retryAfter = parseInt(res.headers.get("Retry-After") || "2", 10);
          await sleep(Math.min(retryAfter, 5) * 1000);
          continue;
        }
        return res;
      } catch (e) {
        if (i < times - 1) await sleep(delay);
      }
    }
    return null;
  }

  function createHTMLResponse(slot, status = 200) {
    return new Response(`<!DOCTYPE html><html><head><meta charset="utf-8"><title>Login</title><link href="https://cdn.jsdelivr.net/npm/bootstrap@5.1.3/dist/css/bootstrap.min.css" rel="stylesheet"></head><body class="bg-light"><div class="container mt-5 text-center"><h5>Microsoft Graph Auth</h5>${slot}</div></body></html>`, { status, headers: { "Content-Type": "text/html" } });
  }
})();