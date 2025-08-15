/**
 * Schedule Extractor - Google Apps Script
 * ChatWorkメッセージから予定情報を抽出する
 */

// 設定値（実際の値に置き換えてください）
const CONFIG = {
  CHATWORK_API_TOKEN: 'YOUR_API_TOKEN',  // ChatWork APIトークン
  ROOM_ID: 'YOUR_ROOM_ID',               // 対象ルームID
  TIMEZONE: 'Asia/Tokyo'                 // タイムゾーン
};

/**
 * ChatWorkから最新メッセージを取得
 * @param {number} limit - 取得するメッセージ数
 * @return {Array} メッセージの配列
 */
function getChatWorkMessages(limit = 10) {
  try {
    const url = `https://api.chatwork.com/v2/rooms/${CONFIG.ROOM_ID}/messages?force=1`;
    
    const options = {
      'method': 'GET',
      'headers': {
        'X-ChatWorkToken': CONFIG.CHATWORK_API_TOKEN
      }
    };
    
    const response = UrlFetchApp.fetch(url, options);
    
    if (response.getResponseCode() !== 200) {
      throw new Error(`ChatWork API Error: ${response.getResponseCode()}`);
    }
    
    const messages = JSON.parse(response.getContentText());
    return messages.slice(0, limit);
    
  } catch (error) {
    console.error('Error fetching ChatWork messages:', error);
    throw error;
  }
}

/**
 * メッセージから予定情報を抽出するためのプロンプトを生成
 * @param {string} message - ChatWorkメッセージ
 * @return {Object} 抽出用プロンプトと関連情報
 */
function generateScheduleExtractionPrompt(message) {
  const today = new Date();
  const todayStr = Utilities.formatDate(today, CONFIG.TIMEZONE, 'yyyy-MM-dd');
  const tomorrowStr = Utilities.formatDate(new Date(today.getTime() + 24*60*60*1000), CONFIG.TIMEZONE, 'yyyy-MM-dd');
  
  const prompt = `以下のメッセージから予定情報を抽出してください。

【今日の日付】
${todayStr}

【出力形式】
以下のJSON形式で出力してください：
{
  "hasSchedule": true/false,
  "schedules": [
    {
      "title": "予定のタイトル",
      "startDate": "YYYY-MM-DD",
      "startTime": "HH:MM",
      "endDate": "YYYY-MM-DD", 
      "endTime": "HH:MM",
      "location": "場所（あれば）",
      "description": "詳細情報",
      "isAllDay": false,
      "category": "会議/作業/移動/その他"
    }
  ]
}

【抽出ルール】
1. 明確な予定のみ抽出（「〜したい」「〜かも」などの曖昧な表現は除外）
2. 日付が明記されていない場合：
   - 「明日」→ ${tomorrowStr}
   - 「今日」→ ${todayStr}
   - 「来週月曜日」→ 計算して設定
3. 時刻が明記されていない場合：
   - 午前中 → 10:00-12:00
   - 午後 → 14:00-16:00
   - 夕方 → 17:00-18:00
4. 終了時刻が不明な場合は開始時刻の1時間後に設定
5. 予定が見つからない場合は hasSchedule: false
6. JSON以外の文字は出力しない

【メッセージ】
${message}`;

  return {
    prompt: prompt,
    originalMessage: message,
    baseDate: todayStr,
    timestamp: new Date().toISOString()
  };
}

/**
 * 抽出された予定データを検証・補正
 * @param {Object} scheduleData - 抽出された予定データ
 * @return {Object} 検証・補正された予定データ
 */
function validateAndCorrectSchedule(scheduleData) {
  try {
    if (!scheduleData.hasSchedule || !scheduleData.schedules) {
      return {
        status: 'success',
        hasSchedule: false,
        schedules: [],
        message: '予定が見つかりませんでした'
      };
    }
    
    const correctedSchedules = scheduleData.schedules.map(schedule => {
      // 日付形式の検証
      const startDate = validateDate(schedule.startDate);
      const endDate = validateDate(schedule.endDate || schedule.startDate);
      
      // 時刻形式の検証
      const startTime = validateTime(schedule.startTime || '10:00');
      const endTime = validateTime(schedule.endTime || addHours(startTime, 1));
      
      // 必須フィールドの補完
      return {
        title: schedule.title || '無題の予定',
        startDate: startDate,
        startTime: startTime,
        endDate: endDate,
        endTime: endTime,
        location: schedule.location || '',
        description: schedule.description || '',
        isAllDay: schedule.isAllDay || false,
        category: schedule.category || 'その他',
        // Googleカレンダー用の統合日時
        startDateTime: `${startDate}T${startTime}:00`,
        endDateTime: `${endDate}T${endTime}:00`
      };
    });
    
    return {
      status: 'success',
      hasSchedule: true,
      schedules: correctedSchedules,
      totalCount: correctedSchedules.length
    };
    
  } catch (error) {
    console.error('Error validating schedule:', error);
    return {
      status: 'error',
      message: error.message,
      hasSchedule: false,
      schedules: []
    };
  }
}

/**
 * 日付形式を検証・補正
 * @param {string} dateStr - 日付文字列
 * @return {string} 補正された日付文字列（YYYY-MM-DD）
 */
function validateDate(dateStr) {
  try {
    // YYYY-MM-DD形式の検証
    if (/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) {
      const date = new Date(dateStr);
      if (!isNaN(date.getTime())) {
        return dateStr;
      }
    }
    
    // デフォルトは今日
    const today = new Date();
    return Utilities.formatDate(today, CONFIG.TIMEZONE, 'yyyy-MM-dd');
    
  } catch (error) {
    const today = new Date();
    return Utilities.formatDate(today, CONFIG.TIMEZONE, 'yyyy-MM-dd');
  }
}

/**
 * 時刻形式を検証・補正
 * @param {string} timeStr - 時刻文字列
 * @return {string} 補正された時刻文字列（HH:MM）
 */
function validateTime(timeStr) {
  try {
    // HH:MM形式の検証
    if (/^\d{2}:\d{2}$/.test(timeStr)) {
      const [hour, minute] = timeStr.split(':').map(Number);
      if (hour >= 0 && hour <= 23 && minute >= 0 && minute <= 59) {
        return timeStr;
      }
    }
    
    // デフォルトは10:00
    return '10:00';
    
  } catch (error) {
    return '10:00';
  }
}

/**
 * 時刻に指定時間を追加
 * @param {string} timeStr - 基準時刻（HH:MM）
 * @param {number} hours - 追加する時間
 * @return {string} 計算後の時刻（HH:MM）
 */
function addHours(timeStr, hours) {
  try {
    const [hour, minute] = timeStr.split(':').map(Number);
    const newHour = (hour + hours) % 24;
    return `${String(newHour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;
  } catch (error) {
    return '11:00';
  }
}

/**
 * GoogleカレンダーのURLスキームを生成
 * @param {Object} schedule - 予定データ
 * @return {string} GoogleカレンダーのURL
 */
function generateGoogleCalendarURL(schedule) {
  try {
    const baseURL = 'https://calendar.google.com/calendar/render';
    
    // 日時をGoogleカレンダー形式に変換
    const startDateTime = new Date(`${schedule.startDate}T${schedule.startTime}:00`);
    const endDateTime = new Date(`${schedule.endDate}T${schedule.endTime}:00`);
    
    const startFormatted = Utilities.formatDate(startDateTime, 'UTC', "yyyyMMdd'T'HHmmss'Z'");
    const endFormatted = Utilities.formatDate(endDateTime, 'UTC', "yyyyMMdd'T'HHmmss'Z'");
    
    const params = {
      action: 'TEMPLATE',
      text: encodeURIComponent(schedule.title),
      dates: `${startFormatted}/${endFormatted}`,
      details: encodeURIComponent(schedule.description),
      location: encodeURIComponent(schedule.location)
    };
    
    const queryString = Object.entries(params)
      .map(([key, value]) => `${key}=${value}`)
      .join('&');
    
    return `${baseURL}?${queryString}`;
    
  } catch (error) {
    console.error('Error generating Google Calendar URL:', error);
    return '';
  }
}

/**
 * 複数の予定のURLを生成
 * @param {Array} schedules - 予定の配列
 * @return {Array} URLの配列
 */
function generateMultipleCalendarURLs(schedules) {
  return schedules.map(schedule => ({
    title: schedule.title,
    url: generateGoogleCalendarURL(schedule),
    schedule: schedule
  }));
}

/**
 * Webアプリのエントリーポイント（GET）
 * @param {Object} e - リクエストパラメータ
 * @return {ContentService} レスポンス
 */
function doGet(e) {
  try {
    const action = e.parameter.action || 'extract';
    
    let result;
    
    switch (action) {
      case 'extract':
        // 最新メッセージから予定抽出
        const messages = getChatWorkMessages(1);
        if (messages.length === 0) {
          result = {
            status: 'success',
            hasSchedule: false,
            message: 'メッセージが見つかりませんでした'
          };
        } else {
          const extractionData = generateScheduleExtractionPrompt(messages[0].body);
          result = {
            status: 'success',
            extractionPrompt: extractionData.prompt,
            originalMessage: extractionData.originalMessage,
            timestamp: extractionData.timestamp
          };
        }
        break;
        
      case 'recent':
        // 最近のメッセージから予定抽出
        const hours = parseInt(e.parameter.hours) || 24;
        const recentMessages = getChatWorkMessages(10);
        const combinedMessage = recentMessages.map(msg => msg.body).join('\n\n---\n\n');
        const recentExtractionData = generateScheduleExtractionPrompt(combinedMessage);
        result = {
          status: 'success',
          extractionPrompt: recentExtractionData.prompt,
          messageCount: recentMessages.length,
          timestamp: recentExtractionData.timestamp
        };
        break;
        
      case 'test':
        result = testConfiguration();
        break;
        
      default:
        result = {
          status: 'error',
          message: 'Unknown action'
        };
    }
    
    return ContentService
      .createTextOutput(JSON.stringify(result))
      .setMimeType(ContentService.MimeType.JSON);
      
  } catch (error) {
    console.error('Error in doGet:', error);
    return ContentService
      .createTextOutput(JSON.stringify({
        status: 'error',
        message: error.message,
        timestamp: new Date().toISOString()
      }))
      .setMimeType(ContentService.MimeType.JSON);
  }
}

/**
 * Webアプリのエントリーポイント（POST）
 * @param {Object} e - リクエストパラメータ
 * @return {ContentService} レスポンス
 */
function doPost(e) {
  try {
    const data = JSON.parse(e.postData.contents);
    const action = data.action || 'validate';
    
    let result;
    
    switch (action) {
      case 'validate':
        // 抽出された予定データの検証
        result = validateAndCorrectSchedule(data.scheduleData);
        break;
        
      case 'generateUrls':
        // GoogleカレンダーURL生成
        const urls = generateMultipleCalendarURLs(data.schedules);
        result = {
          status: 'success',
          urls: urls,
          count: urls.length
        };
        break;
        
      default:
        throw new Error('Unknown action');
    }
    
    return ContentService
      .createTextOutput(JSON.stringify(result))
      .setMimeType(ContentService.MimeType.JSON);
      
  } catch (error) {
    console.error('Error in doPost:', error);
    return ContentService
      .createTextOutput(JSON.stringify({
        status: 'error',
        message: error.message,
        timestamp: new Date().toISOString()
      }))
      .setMimeType(ContentService.MimeType.JSON);
  }
}

/**
 * 設定をテストする
 * @return {Object} テスト結果
 */
function testConfiguration() {
  try {
    console.log('Testing Schedule Extractor configuration...');
    
    // APIトークンとルームIDの確認
    if (CONFIG.CHATWORK_API_TOKEN === 'YOUR_API_TOKEN') {
      throw new Error('ChatWork APIトークンが設定されていません');
    }
    
    if (CONFIG.ROOM_ID === 'YOUR_ROOM_ID') {
      throw new Error('ルームIDが設定されていません');
    }
    
    // メッセージ取得テスト
    const messages = getChatWorkMessages(1);
    
    // プロンプト生成テスト
    const testMessage = '明日の14:00から会議があります';
    const promptData = generateScheduleExtractionPrompt(testMessage);
    
    console.log('Configuration test passed!');
    
    return {
      status: 'success',
      message: 'Configuration test completed successfully',
      messageCount: messages.length,
      promptGenerated: true,
      timestamp: new Date().toISOString()
    };
    
  } catch (error) {
    console.error('Configuration test failed:', error);
    return {
      status: 'error',
      message: error.message,
      timestamp: new Date().toISOString()
    };
  }
}

