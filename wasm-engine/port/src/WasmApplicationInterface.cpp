#include "StdAfx.h"
#include "WasmApplicationInterface.h"
#include "Host.h"
#include "WasmHtmlMapUI.h"
#include "WasmHttpConnection.h"
#include "WasmUserbar.h"
#include <zToolsO/CommonObjectTransporter.h>
#include <zToolsO/ExceptionHolder.h>
#include <zToolsO/RaiiHelpers.h>
#include <zToolsO/Encoders.h>
#include <zUtilO/ExecutionStack.h>
#include <zUtilO/MediaStore.h>
#include <zUtilO/PortableColor.h>
#include <zUtilO/TemporaryFile.h>
#include <zUtilO/Viewers.h>
#include <zHtml/NavigationAddress.h>
#include <zHtml/PortableLocalhost.h>
#include <zHtml/WebViewSyncOperationMarker.h>
#include <zAppO/Application.h>
#include <zAppO/Properties/ApplicationProperties.h>
#include <zBridgeO/NPff.h>
#include <zEngineO/PffExecutor.h>
#include <zEngineO/SystemApp.h>
#include <zMessageO/Messages.h>
#include <zNetwork/FtpConnection.h>
#include <zNetwork/FileInfo.h>
#include <zNetwork/LoginCredentials.h>
#include <zNetwork/OAuth2Authorizer.h>
#include <zNetwork/SyncException.h>
#include <zSyncO/BluetoothDeviceInfo.h>
#include <zSyncO/IBluetoothAdapter.h>
#include <zSyncO/IObexTransport.h>
#include <zAction/ActionInvoker.h>
#include <mapbox/geometry.hpp>


namespace
{
    WasmApplicationInterface* Instance = nullptr;

    // used when the host gives no size (there is no host, or no window)
    constexpr int DefaultDisplayWidth  = 1280;
    constexpr int DefaultDisplayHeight = 800;

    // the engine reports progress far more often than a person can see it change
    constexpr double ProgressPauseIntervalMilliseconds = 100;


    std::string ToUtf8(const CString& text)
    {
        return UTF8Convert::WideToUTF8(wstring_view(text));
    }


    CString ToCString(const std::string_view text_sv)
    {
        return UTF8Convert::UTF8ToWide<CString>(text_sv);
    }


    // the texts of a dialog's rows: each row has one text for each column
    void WriteRows(JsonWriter& json_writer, const std::string_view key_sv, const std::vector<std::vector<CString>*>& data, const bool only_first_column)
    {
        json_writer.BeginArray(key_sv);

        for( const std::vector<CString>* const row : data )
        {
            if( only_first_column )
            {
                CString text = ( row != nullptr && !row->empty() ) ? row->front() : CString();
                text.TrimRight();
                json_writer.Write(ToUtf8(text));
            }

            else
            {
                json_writer.BeginArray();

                if( row != nullptr )
                {
                    for( const CString& text : *row )
                        json_writer.Write(ToUtf8(text));
                }

                json_writer.EndArray();
            }
        }

        json_writer.EndArray();
    }


    void WriteTexts(JsonWriter& json_writer, const std::string_view key_sv, const std::vector<CString>* const texts)
    {
        if( texts == nullptr )
        {
            json_writer.WriteNull(key_sv);
            return;
        }

        json_writer.BeginArray(key_sv);

        for( const CString& text : *texts )
            json_writer.Write(ToUtf8(text));

        json_writer.EndArray();
    }


    // a selection made in a dialog: a one-based index, with 0 (or nothing) when the dialog was dismissed
    int ReadSelection(const JsonNode& result, const size_t number_choices)
    {
        int selection = 0;

        if( result.IsNumber() )
        {
            selection = result.Get<int>();
        }

        else if( result.IsObject() && result.Contains("index") )
        {
            selection = result.GetOrDefault("index", 0);
        }

        return ( selection >= 1 && static_cast<size_t>(selection) <= number_choices ) ? selection : 0;
    }


    std::optional<std::string> ReadOptionalText(const JsonNode& result, const std::string_view key_in_object_sv)
    {
        if( result.IsString() )
            return result.Get<std::string>();

        if( result.IsObject() && result.Contains(key_in_object_sv) )
        {
            const JsonNode value = result.Get(key_in_object_sv);

            if( value.IsString() )
                return value.Get<std::string>();
        }

        return std::nullopt;
    }


    bool ReadBool(const std::optional<JsonNode>& result, const bool value_when_not_given)
    {
        if( !result.has_value() )
            return value_when_not_given;

        return result->IsBoolean() ? result->Get<bool>() :
               result->IsNumber()  ? ( result->Get<double>() != 0 ) :
               result->IsNull()    ? value_when_not_given :
                                     true;
    }


    // The reading that the engine parses is latitude;longitude;altitude;satellites;accuracy;readtime,
    // with -1 for a value that the device did not report (see TranslateGPSReading in engine/GpsFuncs.cpp).
    CString CreateGpsReading(const std::optional<JsonNode>& result)
    {
        if( !result.has_value() || result->IsNull() )
            return CString();

        if( result->IsString() )
            return ToCString(result->Get<std::string>()); // "cancel", or a reading that the host formatted itself

        if( !result->IsObject() || !result->Contains("latitude") || !result->Contains("longitude") )
            return CString();

        if( result->GetOrDefault("canceled", false) )
            return _T("cancel");

        auto value_or_not_reported = [&](const std::string_view key_sv)
        {
            const JsonNode value = result->GetOrEmpty(key_sv);
            return value.IsNumber() ? value.Get<double>() : -1.0;
        };

        return FormatText(_T("%0.9f;%0.9f;%0.9f;%d;%0.9f;%d"),
                          result->Get<double>("latitude"),
                          result->Get<double>("longitude"),
                          value_or_not_reported("altitude"),
                          static_cast<int>(value_or_not_reported("satellites")),
                          value_or_not_reported("accuracy"),
                          static_cast<int>(std::max(value_or_not_reported("readTime"), 0.0)));
    }


    const char* ToText(const BaseMap base_map)
    {
        return ( base_map == BaseMap::Normal )    ? "normal" :
               ( base_map == BaseMap::Hybrid )    ? "hybrid" :
               ( base_map == BaseMap::Satellite ) ? "satellite" :
               ( base_map == BaseMap::Terrain )   ? "terrain" :
                                                    "none";
    }


    // the details that every answer to device.getInfo may hold
    std::optional<JsonNode> GetDeviceInfo()
    {
        std::optional<JsonNode> device_info = WebHost::TryCall("device.getInfo");

        if( device_info.has_value() && !device_info->IsObject() )
            device_info.reset();

        return device_info;
    }


    // values of the page that the engine can read without a host
    std::optional<double> GetGlobalNumber(const char* const name)
    {
        const emscripten::val value = emscripten::val::global(name);
        return value.isNumber() ? std::make_optional(value.as<double>()) : std::nullopt;
    }


    // --------------------------------------------------------------------------
    // services that a browser cannot provide
    // --------------------------------------------------------------------------

    constexpr const char* BluetoothNotAvailable = "Bluetooth synchronization is not available in a web browser.";
    constexpr const char* FtpNotAvailable       = "FTP is not available in a web browser. Use a CSWeb, Dropbox or other HTTP server.";


    class WasmBluetoothAdapter : public IBluetoothAdapter
    {
    public:
        std::unique_ptr<IObexTransport> ConnectToRemoteDevice(const std::string& /*remoteDeviceName*/, const std::string& /*remoteDeviceAddress*/,
                                                              GUID /*serviceUuid*/, SyncListener* /*sync_listener*/) override
        {
            throw SyncConnectionError(BluetoothNotAvailable);
        }

        std::unique_ptr<IObexTransport> AcceptConnection(GUID /*serviceUuid*/, SyncListener* /*sync_listener*/) override
        {
            throw SyncConnectionError(BluetoothNotAvailable);
        }

        void Enable() override           { }
        void Disable() override          { }
        bool IsEnabled() const override  { return false; }
        std::string GetName() const override { return std::string(); }

        void SetName(const std::string& /*bluetooth_name*/) override
        {
            throw CSProException(BluetoothNotAvailable);
        }
    };


    class WasmFtpConnection : public FtpConnection
    {
    public:
        void Download(const std::string& /*remote_file_path*/, std::ostream& /*output_stream*/) override                               { Refuse(); }
        void Upload(std::istream& /*input_stream*/, int64_t /*input_size_bytes*/, const std::string& /*remote_file_path*/) override    { Refuse(); }
        bool FileExists(const std::string& /*remote_path*/) override                                                                   { Refuse(); }
        bool FileIsRegular(const std::string& /*remote_path*/) override                                                                { Refuse(); }
        bool FileIsDirectory(const std::string& /*remote_path*/) override                                                              { Refuse(); }
        int64_t FileModifiedTime(const std::string& /*remote_path*/) override                                                          { Refuse(); }
        std::vector<FileInfo> GetDirectoryListing(const std::string& /*remote_directory_path*/, bool /*request_file_md5s*/) override   { Refuse(); }
        void FileRename(const std::string& /*old_remote_file_path*/, const std::string& /*new_remote_file_path*/) override             { Refuse(); }
        void FileDelete(const std::string& /*remote_file_path*/) override                                                              { Refuse(); }
        void DirectoryDelete(const std::string& /*remote_directory_path*/) override                                                    { Refuse(); }

    protected:
        std::string DoConnect(const std::string& /*username*/, const std::string& /*password*/) override { Refuse(); }
        void DoDisconnect() override { }

    private:
        [[noreturn]] static void Refuse()
        {
            throw SyncConnectionError(FtpNotAvailable);
        }
    };


    // --------------------------------------------------------------------------
    // the caller used to ask the Action Invoker for the input of the dialog that is about to show
    // --------------------------------------------------------------------------

    class EngineCaller : public ActionInvoker::Caller
    {
    public:
        int GetCallerId() const override       { return 0; }
        CancelFlag& GetCancelFlag() override   { return m_cancelFlag; }
        std::string GetRootDirectory() override { return std::string(); }

    private:
        CancelFlag m_cancelFlag;
    };


    SharableString GetDialogInputData()
    {
        try
        {
            EngineCaller caller;
            const ActionInvoker::Result result = ObjectTransporter::GetActionInvokerRuntime()->ProcessAction(ActionInvoker::Action::UI_getInputData,
                                                                                                             SharableString(), caller);
            if( result.GetType() == ActionInvoker::Result::Type::JsonText )
                return result.GetStringResult();
        }

        catch( const CSProException& )
        {
            // no application is running, or no input was set for the dialog
        }

        return SharableString();
    }


    // values kept here when the host does not store them, so that what the engine sets it can read back
    std::map<std::string, std::string>& GetLocalProperties()
    {
        static std::map<std::string, std::string> properties;
        return properties;
    }

    std::map<std::string, std::string>& GetLocalCredentials()
    {
        static std::map<std::string, std::string> credentials;
        return credentials;
    }
}


// --------------------------------------------------------------------------
// construction
// --------------------------------------------------------------------------

WasmApplicationInterface::WasmApplicationInterface(CoreEntryEngineInterface* const core_interface)
    :   m_pCoreEngineInterface(core_interface),
        m_engineUIProcessor(*this),
        m_progressDialogCanceled(false),
        m_lastProgressPauseTime(0),
        m_nextMapId(1)
{
    ASSERT(Instance == nullptr);
    Instance = this;
}


WasmApplicationInterface::~WasmApplicationInterface()
{
    if( Instance == this )
        Instance = nullptr;
}


WasmApplicationInterface& WasmApplicationInterface::GetInstance()
{
    ASSERT(Instance != nullptr);
    return *Instance;
}


ObjectTransporter* WasmApplicationInterface::GetObjectTransporter()
{
    // The engine gives the object transporter of the application that is running. With no program on
    // the execution stack there is none, and the engine's function cannot be called; a page can still
    // use the Action Invoker then (to read a file, say), with the services that need no application.
    if( m_pCoreEngineInterface == nullptr || ExecutionStack::GetEntries().empty() )
    {
        if( m_standaloneObjectTransporter == nullptr )
            m_standaloneObjectTransporter = std::make_unique<CommonObjectTransporter>();

        return m_standaloneObjectTransporter.get();
    }

    return m_pCoreEngineInterface->GetObjectTransporter();
}


// --------------------------------------------------------------------------
// the page
// --------------------------------------------------------------------------

void WasmApplicationInterface::RefreshPage(const RefreshPageContents contents)
{
    WebHost::TryCall("ui.refreshPage", WebHost::Arguments(
        [&](JsonWriter& json_writer)
        {
            json_writer.Write("contents", ( contents == RefreshPageContents::Notes ) ? "notes" : "all");
        }));
}


void WasmApplicationInterface::DisplayErrorMessage(const cs::string_view_sz error_message_sv)
{
    ShowModalDialog("", error_message_sv, MB_OK);
}


int WasmApplicationInterface::ShowModalDialog(const cs::string_view_sz title_sv, const cs::string_view_sz message_sv, const int mbType)
{
    const int buttons = ( mbType & 0x0F );
    const bool yes_no = ( buttons == MB_YESNO );

    const std::optional<JsonNode> result = WebHost::TryRequest("ui.showModalDialog", WebHost::Arguments(
        [&](JsonWriter& json_writer)
        {
            json_writer.Write("title", std::string_view(title_sv))
                       .Write("message", std::string_view(message_sv))
                       .Write("type", yes_no                       ? "yesNo" :
                                      ( buttons == MB_OKCANCEL )   ? "okCancel" :
                                                                     "ok")
                       .Write("mbType", mbType);
        }));

    // the answer is the name of the button, the Windows number of the button, or true for the first button
    bool first_button = false;

    if( !result.has_value() )
    {
        // with nobody to show the message to, it is written where a developer will see it
        fprintf(stderr, "%s%s%s\n", title_sv.c_str(), title_sv.empty() ? "" : ": ", message_sv.c_str());
        first_button = ( buttons == MB_OK );
    }

    else if( result->IsString() )
    {
        const std::string button = result->Get<std::string>();
        first_button = ( SO::EqualsNoCase(button, "ok") || SO::EqualsNoCase(button, "yes") );
    }

    else if( result->IsBoolean() )
    {
        first_button = result->Get<bool>();
    }

    else if( result->IsNumber() )
    {
        const int button = result->Get<int>();
        first_button = ( button == IDOK || button == IDYES );
    }

    else
    {
        first_button = ( buttons == MB_OK );
    }

    return yes_no ? ( first_button ? IDYES : IDNO ) :
                    ( first_button ? IDOK  : IDCANCEL );
}


int WasmApplicationInterface::ShowMessage(const CString& title, const CString& message, const std::vector<CString>& aButtons)
{
    const std::optional<JsonNode> result = WebHost::TryRequest("ui.showMessage", WebHost::Arguments(
        [&](JsonWriter& json_writer)
        {
            json_writer.Write("title", ToUtf8(title))
                       .Write("message", ToUtf8(message));

            WriteTexts(json_writer, "buttons", &aButtons);
        }));

    // The engine expects the zero-based number of the button and asks again when it is negative. Without
    // an answer from the host there is nobody to ask again, so the first button is taken.
    if( !result.has_value() )
    {
        fprintf(stderr, "%s%s%s\n", ToUtf8(title).c_str(), title.IsEmpty() ? "" : ": ", ToUtf8(message).c_str());
        return 0;
    }

    // a message without buttons has nothing to choose: any answer says that the user has seen it
    if( aButtons.empty() )
        return 0;

    return ReadSelection(*result, aButtons.size()) - 1;
}


int WasmApplicationInterface::ShowChoiceDialog(const CString& title, const std::vector<std::vector<CString>*>& data)
{
    const std::optional<JsonNode> result = WebHost::TryRequest("ui.showChoiceDialog", WebHost::Arguments(
        [&](JsonWriter& json_writer)
        {
            json_writer.Write("title", ToUtf8(title));
            WriteRows(json_writer, "choices", data, true);
        }));

    return result.has_value() ? ReadSelection(*result, data.size()) : 0;
}


int WasmApplicationInterface::ShowShowDialog(const std::vector<CString>* const column_titles, const std::vector<PortableColor>* const row_text_colors,
                                             const std::vector<std::vector<CString>*>& data, const CString& heading)
{
    const std::optional<JsonNode> result = WebHost::TryRequest("ui.showShowDialog", WebHost::Arguments(
        [&](JsonWriter& json_writer)
        {
            json_writer.Write("heading", ToUtf8(heading));

            WriteTexts(json_writer, "columns", column_titles); // null for the showarray function
            WriteRows(json_writer, "rows", data, false);

            if( row_text_colors == nullptr )
            {
                json_writer.WriteNull("rowTextColors");
            }

            else
            {
                json_writer.BeginArray("rowTextColors");

                for( const PortableColor& color : *row_text_colors )
                    json_writer.Write(color.ToString(false));

                json_writer.EndArray();
            }
        }));

    return result.has_value() ? ReadSelection(*result, data.size()) : 0;
}


int WasmApplicationInterface::ShowSelcaseDialog(const std::vector<CString>* const column_titles, const std::vector<std::vector<CString>*>& data,
                                                const CString& heading, std::vector<bool>* const selections)
{
    const bool multiple = ( selections != nullptr );

    const std::optional<JsonNode> result = WebHost::TryRequest("ui.showSelcaseDialog", WebHost::Arguments(
        [&](JsonWriter& json_writer)
        {
            json_writer.Write("heading", ToUtf8(heading))
                       .Write("multiple", multiple);

            WriteTexts(json_writer, "columns", column_titles);
            WriteRows(json_writer, "rows", data, false);
        }));

    if( !result.has_value() )
        return 0;

    if( !multiple )
        return ReadSelection(*result, data.size());

    // with multiple selection the answer is the list of the rows selected, and the function returns 1
    const JsonNode selected_rows = ( result->IsObject() && result->Contains("indexes") ) ? result->Get("indexes") : *result;

    if( !selected_rows.IsArray() )
        return 0;

    bool any_selected = false;

    for( const JsonNode& selected_row : selected_rows.GetArray() )
    {
        const int selection = ReadSelection(selected_row, std::min(data.size(), selections->size()));

        if( selection != 0 )
        {
            selections->at(selection - 1) = true;
            any_selected = true;
        }
    }

    return any_selected ? 1 : 0;
}


SharableString WasmApplicationInterface::EditNote(const SharableString& note, const std::string& title, const bool case_note)
{
    const std::optional<JsonNode> result = WebHost::TryRequest("ui.editNote", WebHost::Arguments(
        [&](JsonWriter& json_writer)
        {
            json_writer.Write("note", note.IsSet() ? std::string_view(*note) : std::string_view())
                       .Write("title", title)
                       .Write("caseNote", case_note);
        }));

    // nothing is returned when the user cancels, which leaves the note as it was
    if( result.has_value() )
    {
        std::optional<std::string> new_note = ReadOptionalText(*result, "note");

        if( new_note.has_value() )
            return SharableString(std::move(*new_note));
    }

    return note;
}


void WasmApplicationInterface::Prompt(EngineUI::PromptNode& prompt_node)
{
    const std::optional<JsonNode> result = WebHost::TryRequest("ui.prompt", WebHost::Arguments(
        [&](JsonWriter& json_writer)
        {
            json_writer.Write("title", prompt_node.title.IsSet() ? std::string_view(*prompt_node.title) : std::string_view())
                       .Write("initialValue", prompt_node.initial_value.IsSet() ? std::string_view(*prompt_node.initial_value) : std::string_view())
                       .Write("numeric", prompt_node.numeric)
                       .Write("password", prompt_node.password)
                       .Write("upperCase", prompt_node.upper_case)
                       .Write("multiline", prompt_node.multiline);
        }));

    if( result.has_value() )
    {
        std::optional<std::string> text = ReadOptionalText(*result, "value");

        if( text.has_value() )
            prompt_node.return_value = SharableString(std::move(*text));
    }
}


// --------------------------------------------------------------------------
// HTML dialogs and web pages
// --------------------------------------------------------------------------

namespace
{
    // Shows the engine's message dialog (errmsg) with ui.showMessage. The input is the dialog's:
    // { title, message, defaultButtonIndex, buttons: [ { caption, index } ] }, and so is the result:
    // { index }. A button is always chosen: the default one, or the first, when the user chose none.
    SharableString ShowMessageDialogWithoutHtml(const SharableString& input_data_json)
    {
        std::string title;
        std::string message;
        std::vector<std::string> buttons;
        int selected_button_index = 0;

        try
        {
            const JsonNode input = Json::Parse(input_data_json.IsSet() ? std::string_view(*input_data_json) : Json::Text::EmptyObject_sv);

            title = input.GetOrDefault("title", std::string());
            message = input.GetOrDefault("message", std::string());
            selected_button_index = input.GetOrDefault("defaultButtonIndex", 0);

            if( input.Contains("buttons") )
            {
                for( const JsonNode& button : input.GetArray("buttons") )
                    buttons.emplace_back(button.GetOrDefault("caption", std::string()));
            }
        }

        catch( const CSProException& ) { }

        const std::optional<JsonNode> result = WebHost::TryRequest("ui.showMessage", WebHost::Arguments(
            [&](JsonWriter& json_writer)
            {
                json_writer.Write("title", title)
                           .Write("message", message)
                           .Write("buttons", buttons);
            }));

        const size_t number_buttons = std::max<size_t>(buttons.size(), 1);

        if( !result.has_value() )
        {
            // with nobody to show the message to, it is written where a developer will see it
            fprintf(stderr, "%s%s%s\n", title.c_str(), title.empty() ? "" : ": ", message.c_str());
        }

        else if( const int selection = ReadSelection(*result, number_buttons); selection != 0 )
        {
            selected_button_index = selection;
        }

        if( selected_button_index < 1 || static_cast<size_t>(selected_button_index) > number_buttons )
            selected_button_index = 1;

        return SharableString(WebHost::Arguments([&](JsonWriter& json_writer) { json_writer.Write("index", selected_button_index); }));
    }
}


SharableString WasmApplicationInterface::DisplayCSHtmlDlg(const NavigationAddress& navigation_address,
                                                          const std::string* const action_invoker_access_token_override,
                                                          ExceptionHolder* const exception_holder)
{
    return ShowHtmlDialog(navigation_address, action_invoker_access_token_override, SharableString(), exception_holder, true);
}


SharableString WasmApplicationInterface::DisplayHtmlDialogFunctionDlg(const NavigationAddress& navigation_address,
                                                                      const std::string* const action_invoker_access_token_override,
                                                                      const SharableString& display_options_json,
                                                                      ExceptionHolder* const exception_holder)
{
    return ShowHtmlDialog(navigation_address, action_invoker_access_token_override, display_options_json, exception_holder, false);
}


SharableString WasmApplicationInterface::ShowHtmlDialog(const NavigationAddress& navigation_address,
                                                        const std::string* const action_invoker_access_token_override,
                                                        const SharableString& display_options_json,
                                                        ExceptionHolder* const exception_holder, const bool engine_dialog)
{
    const std::string arguments = WebHost::Arguments(
        [&](JsonWriter& json_writer)
        {
            json_writer.Write("name", navigation_address.GetName())
                       .Write("engineDialog", engine_dialog);

            if( navigation_address.IsHtmlFilePath() )
            {
                json_writer.Write("filePath", navigation_address.GetHtmlFilePath())
                           .Write("url", PortableLocalhost::CreateFileUrl(navigation_address.GetHtmlFilePath()));
            }

            else
            {
                json_writer.Write("url", navigation_address.GetUri());
            }

            if( action_invoker_access_token_override != nullptr )
            {
                json_writer.Write("accessToken", *action_invoker_access_token_override);
            }

            else
            {
                json_writer.WriteNull("accessToken");
            }

            // The page of the dialog reads its options and input with the Action Invoker (UI.getDisplayOptions
            // and UI.getInputData). They are given to the host as well, for one that draws the dialog itself.
            auto write_json = [&](const std::string_view key_sv, const SharableString& json_text)
            {
                if( json_text.IsSet() && !json_text->empty() )
                {
                    try
                    {
                        json_writer.Key(key_sv).Write(Json::Parse(*json_text));
                        return;
                    }

                    catch( const CSProException& ) { }
                }

                json_writer.WriteNull(key_sv);
            };

            write_json("displayOptions", display_options_json);
            write_json("inputData", GetDialogInputData());
        });

    // if the Action Invoker closes the dialog with an exception, it is held by the ExceptionHolder
    const RAII::PushOnVectorAndPopOnDestruction<ExceptionHolder*> exception_holder_holder(m_exceptionHolders, exception_holder);

    std::optional<JsonNode> request_result;

    try
    {
        request_result = WebHost::Request("ui.showHtmlDialog", arguments);
    }

    catch( const WebHost::Exception& exception )
    {
        // The engine shows its messages with this dialog and asks again until a button is chosen, so a
        // host that cannot show HTML dialogs still has to answer this one.
        if( !engine_dialog || navigation_address.GetName() != "errmsg" )
            throw;

        if( !exception.IsUnsupported() )
            fprintf(stderr, "The message dialog could not be shown: %s\n", exception.what());

        return ShowMessageDialogWithoutHtml(GetDialogInputData());
    }

    const JsonNode& result = *request_result;

    // the results are JSON text, or nothing when the dialog was closed without a result
    if( result.IsNull() )
        return SharableString();

    if( result.IsString() )
    {
        std::string results_text = result.Get<std::string>();
        return results_text.empty() ? SharableString() : SharableString(std::move(results_text));
    }

    return result.GetNodeAsSharableString();
}


bool WasmApplicationInterface::View(const Viewer& viewer)
{
    const Viewer::Data& data = viewer.GetData();

    if( data.content_type == Viewer::Data::Type::FilePath )
    {
        // a file that has a local file server is an HTML file
        if( !data.local_file_server_root_directory.empty() )
        {
            ViewWebPage(viewer, PortableLocalhost::CreateFileUrl(data.content));
        }

        // any other file is shown by whatever the browser has for its type
        else
        {
            WebHost::Request("ui.view", WebHost::Arguments(
                [&](JsonWriter& json_writer)
                {
                    json_writer.Write("type", "file")
                               .Write("path", data.content)
                               .Write("url", PortableLocalhost::CreateFileUrl(data.content))
                               .Write("title", viewer.GetOptions().title.IsSet() ? std::string_view(*viewer.GetOptions().title) : std::string_view());
                }));
        }
    }

    else
    {
        ASSERT(data.content_type == Viewer::Data::Type::HtmlUrl);
        ViewWebPage(viewer, data.content);
    }

    return true;
}


void WasmApplicationInterface::ViewWebPage(const Viewer& viewer, const std::string& url)
{
    const Viewer::Data& data = viewer.GetData();
    const ViewerOptions& options = viewer.GetOptions();

    const std::string arguments = WebHost::Arguments(
        [&](JsonWriter& json_writer)
        {
            json_writer.Write("type", "html")
                       .Write("url", url)
                       .Write("title", options.title.IsSet() ? std::string_view(*options.title) : std::string_view())
                       .Write("embedded", data.use_embedded_viewers);

            if( data.action_invoker_access_token_override != nullptr )
            {
                json_writer.Write("accessToken", *data.action_invoker_access_token_override);
            }

            else
            {
                json_writer.WriteNull("accessToken");
            }

            if( options.display_options_node != nullptr )
            {
                json_writer.Key("displayOptions").Write(*options.display_options_node);
            }

            else if( options.requested_size.has_value() )
            {
                json_writer.BeginObject("displayOptions")
                           .Write("width", static_cast<int>(options.requested_size->cx))
                           .Write("height", static_cast<int>(options.requested_size->cy))
                           .EndObject();
            }

            else
            {
                json_writer.WriteNull("displayOptions");
            }

            if( options.show_close_button.has_value() )
                json_writer.Write("showCloseButton", *options.show_close_button);
        });

    // if the Action Invoker closes the page with an exception, it is held by the ExceptionHolder
    const RAII::PushOnVectorAndPopOnDestruction<ExceptionHolder*> exception_holder_holder(m_exceptionHolders, data.exception_holder.get());

    WebHost::Request("ui.view", arguments);
}


ExceptionHolder* WasmApplicationInterface::GetTopmostExceptionHolder()
{
    return !m_exceptionHolders.empty() ? m_exceptionHolders.back() :
                                         nullptr;
}


std::string WasmApplicationInterface::GetHtmlDialogsDirectory()
{
    const CNPifFile* const pff = ( m_pCoreEngineInterface != nullptr ) ? m_pCoreEngineInterface->GetPifFile() : nullptr;

    return ( pff != nullptr ) ? ToUtf8(pff->GetHtmlDialogsDirectory()) :
                                std::string();
}


// --------------------------------------------------------------------------
// progress
// --------------------------------------------------------------------------

void WasmApplicationInterface::ShowProgressDialog(const std::string& message)
{
    m_progressDialogCanceled = false;
    m_lastProgressPauseTime = emscripten_get_now();

    WebHost::TryCall("ui.showProgressDialog", WebHost::Arguments(
        [&](JsonWriter& json_writer)
        {
            json_writer.Write("message", message);
        }));

    // the browser draws the dialog only once the engine gives it a turn
    WebHost::Pause();
}


void WasmApplicationInterface::HideProgressDialog()
{
    WebHost::TryCall("ui.hideProgressDialog");
}


bool WasmApplicationInterface::UpdateProgressDialog(const int progressPercent, const std::string* const message)
{
    if( m_progressDialogCanceled )
        return true;

    // -2 means that the progress has not changed (SyncListener::NoProgressUpdate)
    if( message != nullptr || progressPercent >= -1 )
    {
        WebHost::TryCall("ui.updateProgressDialog", WebHost::Arguments(
            [&](JsonWriter& json_writer)
            {
                json_writer.Write("percent", progressPercent);

                if( message != nullptr )
                {
                    json_writer.Write("message", *message);
                }

                else
                {
                    json_writer.WriteNull("message");
                }
            }));
    }

    // A browser neither paints nor handles a click while the engine runs, so every so often the engine
    // gives it a turn: the dialog shows the progress, and Cancel can be pressed.
    const double now = emscripten_get_now();

    if( ( now - m_lastProgressPauseTime ) >= ProgressPauseIntervalMilliseconds )
    {
        m_lastProgressPauseTime = now;
        WebHost::Pause();
    }

    return m_progressDialogCanceled;
}


void WasmApplicationInterface::OnProgressDialogCancel()
{
    m_progressDialogCanceled = true;

    // a request to a server that is in progress does not wait for the next report of progress
    WebHost::CancelHttpRequests();
}


// --------------------------------------------------------------------------
// GPS
// --------------------------------------------------------------------------

bool WasmApplicationInterface::GpsOpen()
{
    return ReadBool(WebHost::TryRequest("gps.open"), false);
}


bool WasmApplicationInterface::GpsClose()
{
    return ReadBool(WebHost::TryRequest("gps.close"), false);
}


CString WasmApplicationInterface::GpsRead(const int waitTime, const int accuracy, const std::optional<std::string>& dialog_text)
{
    return CreateGpsReading(WebHost::TryRequest("gps.read", WebHost::Arguments(
        [&](JsonWriter& json_writer)
        {
            json_writer.Write("waitTime", waitTime)
                       .Write("accuracy", accuracy)
                       .WriteIfHasValue("dialogText", dialog_text);
        })));
}


CString WasmApplicationInterface::GpsReadLast()
{
    return CreateGpsReading(WebHost::TryRequest("gps.readLast"));
}


CString WasmApplicationInterface::GpsReadInteractive(const bool read_interactive_mode, const BaseMapSelection& base_map_selection,
                                                     const std::optional<std::string>& message, const double read_duration)
{
    return CreateGpsReading(WebHost::TryRequest("gps.readInteractive", WebHost::Arguments(
        [&](JsonWriter& json_writer)
        {
            // interactive: the reading is taken where the device is; select: the user picks a place on a map
            json_writer.Write("mode", read_interactive_mode ? "interactive" : "select");

            WriteBaseMapSelection(json_writer, base_map_selection);

            json_writer.WriteIfHasValue("message", message)
                       .Write("readDuration", read_duration);
        })));
}


void WasmApplicationInterface::WriteBaseMapSelection(JsonWriter& json_writer, const BaseMapSelection& base_map_selection)
{
    if( std::holds_alternative<BaseMap>(base_map_selection) )
    {
        json_writer.Write("baseMap", ToText(std::get<BaseMap>(base_map_selection)));
    }

    // a map that is a file is given by its path in the engine's files and by a URL that the page can load
    else
    {
        const std::string& base_map_file_path = std::get<std::string>(base_map_selection);

        json_writer.Write("baseMap", "file")
                   .Write("baseMapPath", base_map_file_path)
                   .Write("baseMapUrl", PortableLocalhost::CreateFileUrl(base_map_file_path));
    }
}


std::wstring WasmApplicationInterface::CreateGpsReadingFromHostAnswer(const JsonNode& answer)
{
    const CString reading = CreateGpsReading(answer);

    return std::wstring(reading.GetString(), reading.GetLength());
}


// --------------------------------------------------------------------------
// synchronization
// --------------------------------------------------------------------------

std::optional<UsernamePassword> WasmApplicationInterface::ShowLoginDialog(const std::string& server, const bool show_invalid_error)
{
    const std::optional<JsonNode> result = WebHost::TryRequest("ui.showLoginDialog", WebHost::Arguments(
        [&](JsonWriter& json_writer)
        {
            json_writer.Write("server", server)
                       .Write("showInvalidError", show_invalid_error);
        }));

    if( !result.has_value() || !result->IsObject() || !result->Contains("username") )
        return std::nullopt;

    return UsernamePassword { result->GetOrDefault("username", std::string()),
                              result->GetOrDefault("password", std::string()) };
}


std::optional<BluetoothDeviceInfo> WasmApplicationInterface::ChooseBluetoothDevice(const GUID& /*service_uuid*/)
{
    // a page cannot open the Bluetooth connection that CSPro synchronizes over
    return std::nullopt;
}


OAuth2Token WasmApplicationInterface::OAuth2Authorize(OAuth2Authorizer& oauth2_authorizer)
{
    const OAuth2AuthenticationParameters& parameters = oauth2_authorizer.GetParameters();

    JsonNode result = Json::Parse(Json::Text::EmptyObject_sv);

    try
    {
        result = WebHost::Request("oauth2.authorize", WebHost::Arguments(
            [&](JsonWriter& json_writer)
            {
                json_writer.Write("clientType", ( parameters.client_type == OAuth2ClientType::Dropbox ) ? "dropbox" : "googleDrive")
                           .Write("clientName", parameters.client_name)
                           .Write("clientId", parameters.client_id)
                           .Write("authorizationEndpoint", parameters.oauth2_endpoint)
                           .Write("tokenEndpoint", parameters.token_endpoint)
                           .Write("errorDescriptionKey", parameters.authorization_error_description_key.empty() ? std::string("error") :
                                                                                                                  parameters.authorization_error_description_key);

                json_writer.BeginObject("parameters");

                for( const auto& [key, value] : parameters.extra_authorization_parameters )
                    json_writer.Write(key, value);

                json_writer.EndObject();
            }));
    }

    catch( const WebHost::Exception& exception )
    {
        if( exception.IsCanceled() )
            throw SyncCancelException();

        if( exception.IsUnsupported() )
            throw SyncConnectionError("Authorization of %s is not available on this page.", parameters.client_name.c_str());

        throw SyncConnectionError("There was an error authenticating with %s: %s", parameters.client_name.c_str(), exception.what());
    }

    // the host answers nothing when the user cancels
    if( result.IsNull() || ( result.IsObject() && result.GetOrDefault("canceled", false) ) )
        throw SyncCancelException();

    if( result.IsObject() )
    {
        // either the host got the token itself...
        if( result.Contains("token") )
        {
            try
            {
                return result.Get("token").Get<OAuth2Token>();
            }

            catch( const CSProException& ) { }
        }

        // ...or it got the code that the engine exchanges for a token
        else if( result.Contains("authorizationCode") )
        {
            return oauth2_authorizer.GetTokenFromAuthorizationCode(result.Get<std::string>("authorizationCode"),
                                                                   Encoders::ToUriComponent(result.GetOrDefault("redirectUri", std::string())));
        }

        else if( result.Contains("error") )
        {
            throw SyncConnectionError("There was an error authenticating with %s: %s", parameters.client_name.c_str(),
                                      result.Get("error").GetNodeAsString().c_str());
        }
    }

    throw SyncConnectionError("Authorization of %s did not succeed.", parameters.client_name.c_str());
}


std::unique_ptr<IBluetoothAdapter> WasmApplicationInterface::CreateBluetoothAdapter()
{
    return std::make_unique<WasmBluetoothAdapter>();
}


std::unique_ptr<HttpConnection> WasmApplicationInterface::CreateHttpConnection()
{
    return std::make_unique<WasmHttpConnection>();
}


std::unique_ptr<FtpConnection> WasmApplicationInterface::CreateFtpConnection()
{
    return std::make_unique<WasmFtpConnection>();
}


bool WasmApplicationInterface::IsNetworkConnected(const bool wifi, const bool mobile)
{
    const std::optional<JsonNode> result = WebHost::TryCall("device.isNetworkConnected", WebHost::Arguments(
        [&](JsonWriter& json_writer)
        {
            json_writer.Write("wifi", wifi)
                       .Write("mobile", mobile);
        }));

    if( result.has_value() )
        return ReadBool(result, true);

    // navigator.onLine, when there is a navigator
    const emscripten::val navigator = emscripten::val::global("navigator");

    if( navigator.isUndefined() || navigator.isNull() )
        return true;

    const emscripten::val online = navigator["onLine"];
    return online.isUndefined() ? true : online.as<bool>();
}


// --------------------------------------------------------------------------
// other programs
// --------------------------------------------------------------------------

void WasmApplicationInterface::EngineAbort()
{
    ShowModalDialog(MGF::GetMessageText(MGF::AbortTitle).GetString(), MGF::GetMessageText(MGF::ErrorEngine).GetString(), MB_OK);
}


bool WasmApplicationInterface::ExecSystem(const std::string& command, const bool wait)
{
    return ReadBool(WebHost::TryRequest("system.exec", WebHost::Arguments(
        [&](JsonWriter& json_writer)
        {
            json_writer.Write("command", command)
                       .Write("wait", wait);
        })), false);
}


bool WasmApplicationInterface::ExecPff(const std::string& pff_file_path)
{
    return ReadBool(WebHost::TryRequest("system.execPff", WebHost::Arguments(
        [&](JsonWriter& json_writer)
        {
            json_writer.Write("path", pff_file_path);
        })), false);
}


bool WasmApplicationInterface::ExecSystemApp(EngineUI::ExecSystemAppNode& exec_system_app_node)
{
    const std::optional<JsonNode> result = WebHost::TryRequest("system.execApp", WebHost::Arguments(
        [&](JsonWriter& json_writer)
        {
            auto write_text = [&](const std::string_view key_sv, const SharableString& text)
            {
                if( text.IsSet() )
                {
                    json_writer.Write(key_sv, *text);
                }

                else
                {
                    json_writer.WriteNull(key_sv);
                }
            };

            write_text("package", exec_system_app_node.package_name);
            write_text("activity", exec_system_app_node.activity_name);

            json_writer.Write("call", exec_system_app_node.evaluated_call);

            json_writer.BeginObject("arguments");

            for( const SystemApp::Argument& argument : exec_system_app_node.system_app.GetArguments() )
            {
                if( !argument.value.has_value() )
                {
                    json_writer.WriteNull(argument.name);
                }

                else if( std::holds_alternative<SharableString>(*argument.value) )
                {
                    write_text(argument.name, std::get<SharableString>(*argument.value));
                }

                else
                {
                    json_writer.Write(argument.name, std::get<double>(*argument.value));
                }
            }

            json_writer.EndObject();
        }));

    if( !result.has_value() || result->IsNull() || ( result->IsBoolean() && !result->Get<bool>() ) )
        return false;

    // the values that the program returned, by name
    if( result->IsObject() )
    {
        const JsonNode results = result->Contains("results") ? result->Get("results") : *result;

        if( results.IsObject() )
        {
            for( const std::string& key : results.GetKeys() )
            {
                const JsonNode value = results.Get(key);

                exec_system_app_node.system_app.SetResult(key, SharableString(value.IsString() ? value.Get<std::string>() :
                                                                                                 value.GetNodeAsString()));
            }
        }
    }

    return true;
}


bool WasmApplicationInterface::RunPffExecutor(EngineUI::RunPffExecutorNode& run_pff_executor_node)
{
    try
    {
        return run_pff_executor_node.pff_executor->Execute(run_pff_executor_node.pff);
    }

    catch(...)
    {
        run_pff_executor_node.thrown_exception = std::current_exception();
        return false;
    }
}


std::string WasmApplicationInterface::GetProperty(const std::string& parameter)
{
    const std::optional<JsonNode> result = WebHost::TryCall("system.getProperty", WebHost::Arguments(
        [&](JsonWriter& json_writer)
        {
            json_writer.Write("name", parameter);
        }));

    if( result.has_value() && result->IsString() )
        return result->Get<std::string>();

    const auto& local_properties = GetLocalProperties();
    const auto lookup = local_properties.find(SO::ToUpper(parameter));

    return ( lookup != local_properties.cend() ) ? lookup->second :
                                                   std::string();
}


void WasmApplicationInterface::SetProperty(const std::string& parameter, const std::string& value)
{
    GetLocalProperties()[SO::ToUpper(parameter)] = value;

    WebHost::TryCall("system.setProperty", WebHost::Arguments(
        [&](JsonWriter& json_writer)
        {
            json_writer.Write("name", parameter)
                       .Write("value", value);
        }));
}


bool WasmApplicationInterface::PartialSave(const bool bPartialSaveClearSkipped, const bool bFromLogic)
{
    return ( m_pCoreEngineInterface != nullptr ) ? m_pCoreEngineInterface->PartialSave(bPartialSaveClearSkipped, bFromLogic) :
                                                   false;
}


// --------------------------------------------------------------------------
// the device
// --------------------------------------------------------------------------

std::tuple<int, int> WasmApplicationInterface::GetMaxDisplaySize() const
{
    const std::optional<JsonNode> device_info = GetDeviceInfo();

    int width = device_info.has_value() ? device_info->GetOrDefault("maxDisplayWidth", 0) : 0;
    int height = device_info.has_value() ? device_info->GetOrDefault("maxDisplayHeight", 0) : 0;

    if( width <= 0 || height <= 0 )
    {
        width = static_cast<int>(GetGlobalNumber("innerWidth").value_or(DefaultDisplayWidth));
        height = static_cast<int>(GetGlobalNumber("innerHeight").value_or(DefaultDisplayHeight));
    }

    return std::make_tuple(std::max(width, 1), std::max(height, 1));
}


std::vector<std::string> WasmApplicationInterface::GetMediaFilePaths(const MediaStore::MediaType media_type) const
{
    const std::optional<JsonNode> result = WebHost::TryCall("device.getMediaFilePaths", WebHost::Arguments(
        [&](JsonWriter& json_writer)
        {
            json_writer.Write("type", ( media_type == MediaStore::MediaType::Audio )  ? "audio" :
                                      ( media_type == MediaStore::MediaType::Images ) ? "images" :
                                                                                        "video");
        }));

    std::vector<std::string> media_file_paths;

    if( result.has_value() && result->IsArray() )
    {
        for( const JsonNode& media_file_path : result->GetArray() )
        {
            if( media_file_path.IsString() )
                media_file_paths.emplace_back(media_file_path.Get<std::string>());
        }
    }

    return media_file_paths;
}


std::string WasmApplicationInterface::GetUsername() const
{
    const std::optional<JsonNode> device_info = GetDeviceInfo();
    std::string username = device_info.has_value() ? device_info->GetOrDefault("username", std::string()) : std::string();

    return !username.empty() ? username :
                               std::string("user");
}


std::string WasmApplicationInterface::GetDeviceId() const
{
    const std::optional<JsonNode> device_info = GetDeviceInfo();
    std::string device_id = device_info.has_value() ? device_info->GetOrDefault("deviceId", std::string()) : std::string();

    if( !device_id.empty() )
        return device_id;

    // Without a host to keep the ID, it is kept in a file next to the applications, so that a server sees
    // the same device each time. Failing that, it lasts until the page is closed.
    if( m_fallbackDeviceId.empty() )
    {
        const std::string& csentry_directory = PlatformInterface::GetInstance()->GetCSEntryDirectory();
        const std::string device_id_file_path = csentry_directory.empty() ? std::string() :
                                                                            Path::Combine(csentry_directory, ".device-id");
        if( !device_id_file_path.empty() )
        {
            if( FILE* const file = fopen(device_id_file_path.c_str(), "rb"); file != nullptr )
            {
                char buffer[64] = { 0 };
                const size_t length = fread(buffer, 1, sizeof(buffer) - 1, file);
                fclose(file);

                m_fallbackDeviceId = SO::Trim(std::string_view(buffer, length));
            }
        }

        if( m_fallbackDeviceId.empty() )
        {
            m_fallbackDeviceId = CreateUuid();

            if( !device_id_file_path.empty() )
            {
                if( FILE* const file = fopen(device_id_file_path.c_str(), "wb"); file != nullptr )
                {
                    fwrite(m_fallbackDeviceId.data(), 1, m_fallbackDeviceId.length(), file);
                    fclose(file);
                }
            }
        }
    }

    return m_fallbackDeviceId;
}


std::string WasmApplicationInterface::GetLocaleLanguage() const
{
    const std::optional<JsonNode> device_info = GetDeviceInfo();
    std::string language = device_info.has_value() ? device_info->GetOrDefault("localeLanguage", std::string()) : std::string();

    if( language.empty() )
    {
        const emscripten::val navigator = emscripten::val::global("navigator");

        if( !navigator.isUndefined() && !navigator.isNull() && navigator["language"].isString() )
            language = navigator["language"].as<std::string>();
    }

    // en-US is given as en, as on the other platforms
    const size_t region_pos = language.find_first_of("-_");

    if( region_pos != std::string::npos )
        language.resize(region_pos);

    return !language.empty() ? language :
                               std::string("en");
}


// What the engine runs on, as the page that hosts it says: a browser's name and version, for example. The
// engine asks once, when logic (getos) or paradata first needs it (zToolsO/Tools.cpp, which
// patches/os-version.patch changes to call this).
namespace WebPlatform { std::string GetVersionNumber(); }

std::string WebPlatform::GetVersionNumber()
{
    const std::optional<JsonNode> device_info = GetDeviceInfo();
    std::string version = device_info.has_value() ? device_info->GetOrDefault("osVersion", std::string()) : std::string();

    if( version.empty() )
    {
        const emscripten::val navigator = emscripten::val::global("navigator");

        if( !navigator.isUndefined() && !navigator.isNull() && navigator["userAgent"].isString() )
            version = navigator["userAgent"].as<std::string>();
    }

    // logic gets the name and the version as one text with a semicolon between them (getos)
    std::replace(version.begin(), version.end(), ';', ',');

    return version;
}


void WasmApplicationInterface::ParadataDeviceInfoQuery(Paradata::ApplicationEvent::DeviceInfo& device_info)
{
    const std::optional<JsonNode> host_device_info = GetDeviceInfo();

    if( !host_device_info.has_value() )
        return;

    auto read = [&](std::string& value, const std::string_view key_sv)
    {
        const JsonNode node = host_device_info->GetOrEmpty(key_sv);

        if( node.IsString() )
        {
            value = node.Get<std::string>();
        }

        else if( node.IsNumber() )
        {
            value = node.GetNodeAsString();
        }
    };

    read(device_info.screen_width, "screenWidth");
    read(device_info.screen_height, "screenHeight");
    read(device_info.screen_inches, "screenInches");
    read(device_info.memory_ram, "memoryRam");
    read(device_info.battery_capacity, "batteryCapacity");
    read(device_info.device_brand, "deviceBrand");
    read(device_info.device_device, "deviceDevice");
    read(device_info.device_hardware, "deviceHardware");
    read(device_info.device_manufacturer, "deviceManufacturer");
    read(device_info.device_model, "deviceModel");
    read(device_info.device_processor, "deviceProcessor");
    read(device_info.device_product, "deviceProduct");
}


void WasmApplicationInterface::ParadataDeviceStateQuery(Paradata::DeviceStateEvent::DeviceState& device_state)
{
    const std::optional<JsonNode> host_device_state = WebHost::TryCall("device.getState");

    if( !host_device_state.has_value() || !host_device_state->IsObject() )
        return;

    auto read_bool = [&](const std::string_view key_sv) -> std::optional<bool>
    {
        const JsonNode node = host_device_state->GetOrEmpty(key_sv);
        return node.IsBoolean() ? std::make_optional(node.Get<bool>()) : std::nullopt;
    };

    auto read_double = [&](const std::string_view key_sv) -> std::optional<double>
    {
        const JsonNode node = host_device_state->GetOrEmpty(key_sv);
        return node.IsNumber() ? std::make_optional(node.Get<double>()) : std::nullopt;
    };

    auto read_text = [&](const std::string_view key_sv) -> std::optional<std::string>
    {
        const JsonNode node = host_device_state->GetOrEmpty(key_sv);
        return node.IsString() ? std::make_optional(node.Get<std::string>()) : std::nullopt;
    };

    device_state.bluetooth_enabled = read_bool("bluetoothEnabled").value_or(false);
    device_state.gps_enabled = read_bool("gpsEnabled");
    device_state.wifi_enabled = read_bool("wifiEnabled").value_or(false);
    device_state.wifi_ssid = read_text("wifiSsid");
    device_state.mobile_network_enabled = read_bool("mobileNetworkEnabled");
    device_state.mobile_network_type = read_text("mobileNetworkType");
    device_state.mobile_network_name = read_text("mobileNetworkName");
    device_state.mobile_network_strength = read_double("mobileNetworkStrength");
    device_state.battery_level = read_double("batteryLevel");
    device_state.battery_charging = read_bool("batteryCharging");
    device_state.screen_brightness = read_double("screenBrightness");
    device_state.screen_orientation_portrait = read_bool("screenOrientationPortrait").value_or(false);
}


void WasmApplicationInterface::ParadataDriverManager(const Paradata::PortableMessage msg, const Application* const application)
{
    const bool query_cached_events = ( msg == Paradata::PortableMessage::QueryCachedEvents );

    const std::optional<JsonNode> result = WebHost::TryCall("paradata.driverManager", WebHost::Arguments(
        [&](JsonWriter& json_writer)
        {
            json_writer.Write("message", ( msg == Paradata::PortableMessage::StopLogger )  ? "stopLogger" :
                                         ( msg == Paradata::PortableMessage::StartLogger ) ? "startLogger" :
                                         query_cached_events                               ? "queryCachedEvents" :
                                                                                             "updateBackgroundCollectionParameters");

            if( msg == Paradata::PortableMessage::UpdateBackgroundCollectionParameters && application != nullptr )
                json_writer.Write("gpsLocationIntervalMinutes", application->GetApplicationProperties().GetParadataProperties().GetGpsLocationIntervalMinutes());
        }));

    // the events that the host collected while the engine was not asking (background GPS readings)
    if( query_cached_events && result.has_value() && result->IsArray() && m_pCoreEngineInterface != nullptr )
    {
        std::vector<std::string> event_strings;

        for( const JsonNode& event_string : result->GetArray() )
        {
            if( event_string.IsString() )
                event_strings.emplace_back(event_string.Get<std::string>());
        }

        if( !event_strings.empty() )
            m_pCoreEngineInterface->ProcessParadataCachedEvents(event_strings);
    }
}


double WasmApplicationInterface::GetUpTime()
{
    // the seconds since the page was opened, which is the closest that a page has to the time since start-up
    return emscripten_get_now() / 1000.0;
}


// --------------------------------------------------------------------------
// credentials
// --------------------------------------------------------------------------

void WasmApplicationInterface::StoreCredential(const std::string& attribute, const std::string& secret_value)
{
    const std::optional<JsonNode> result = WebHost::TryRequest("credentials.store", WebHost::Arguments(
        [&](JsonWriter& json_writer)
        {
            json_writer.Write("attribute", attribute)
                       .Write("value", secret_value);
        }));

    // without a host that stores it, the credential is kept until the page is closed
    if( !result.has_value() )
        GetLocalCredentials()[attribute] = secret_value;
}


std::string WasmApplicationInterface::RetrieveCredential(const std::string& attribute)
{
    const std::optional<JsonNode> result = WebHost::TryRequest("credentials.retrieve", WebHost::Arguments(
        [&](JsonWriter& json_writer)
        {
            json_writer.Write("attribute", attribute);
        }));

    if( result.has_value() )
        return result->IsString() ? result->Get<std::string>() : std::string();

    const auto& local_credentials = GetLocalCredentials();
    const auto lookup = local_credentials.find(attribute);

    return ( lookup != local_credentials.cend() ) ? lookup->second :
                                                    std::string();
}


#ifdef CSWEB_ENGINE_HAS_SECURE_STORE

// The secure store is provided only by a host that has one. Without it the engine is told that there is
// no secure store, and it refuses to keep a secret rather than keep it unprotected.

std::string WasmApplicationInterface::GetSecureBackend()
{
    const std::optional<JsonNode> result = WebHost::TryCall("secureStore.getBackend");

    return ( result.has_value() && result->IsString() ) ? result->Get<std::string>() :
                                                          std::string();
}


bool WasmApplicationInterface::StoreSecret(const std::string& alias, const std::string& secret_value)
{
    return ReadBool(WebHost::TryRequest("secureStore.store", WebHost::Arguments(
        [&](JsonWriter& json_writer)
        {
            json_writer.Write("alias", alias)
                       .Write("value", secret_value);
        })), false);
}


std::string WasmApplicationInterface::RetrieveSecret(const std::string& alias)
{
    const std::optional<JsonNode> result = WebHost::TryRequest("secureStore.retrieve", WebHost::Arguments(
        [&](JsonWriter& json_writer)
        {
            json_writer.Write("alias", alias);
        }));

    return ( result.has_value() && result->IsString() ) ? result->Get<std::string>() :
                                                          std::string();
}


bool WasmApplicationInterface::DeleteSecret(const std::string& alias)
{
    return ReadBool(WebHost::TryRequest("secureStore.delete", WebHost::Arguments(
        [&](JsonWriter& json_writer)
        {
            json_writer.Write("alias", alias);
        })), false);
}

#endif // CSWEB_ENGINE_HAS_SECURE_STORE


std::optional<std::string> WasmApplicationInterface::GetPassword(const std::string& title, const std::string& description, const bool file_exists)
{
    const std::optional<JsonNode> result = WebHost::TryRequest("ui.getPassword", WebHost::Arguments(
        [&](JsonWriter& json_writer)
        {
            json_writer.Write("title", title)
                       .Write("description", description)
                       .Write("fileExists", file_exists);
        }));

    return result.has_value() ? ReadOptionalText(*result, "password") :
                                std::nullopt;
}


// --------------------------------------------------------------------------
// camera, barcodes and audio
// --------------------------------------------------------------------------

bool WasmApplicationInterface::CaptureImage(EngineUI::CaptureImageNode& capture_image_node)
{
    // The host writes the image to a file in the engine's file system and gives the path of the file. The
    // engine deletes the file when it has read the image, so the file must outlast this function.
    const std::string suggested_path = Path::Combine(GetTempDirectory(), "image-" + CreateUuid());

    const std::optional<JsonNode> result = WebHost::TryRequest("ui.captureImage", WebHost::Arguments(
        [&](JsonWriter& json_writer)
        {
            json_writer.Write("action", ( capture_image_node.action == EngineUI::CaptureImageNode::Action::TakePhoto ) ? "takePhoto" : "captureSignature");

            if( capture_image_node.overlay_message.IsSet() )
            {
                json_writer.Write("overlayMessage", *capture_image_node.overlay_message);
            }

            else
            {
                json_writer.WriteNull("overlayMessage");
            }

            json_writer.Write("suggestedPath", suggested_path);
        }));

    std::optional<std::string> image_file_path = result.has_value() ? ReadOptionalText(*result, "path") :
                                                                      std::nullopt;

    if( !image_file_path.has_value() || !PortableFunctions::FileIsRegular(*image_file_path) )
    {
        // nothing was captured; a file that the host started to write is not left behind
        PortableFunctions::FileDelete(suggested_path);
        return false;
    }

    capture_image_node.output_file_path = std::move(*image_file_path);

    return true;
}


SharableString WasmApplicationInterface::BarcodeRead(const std::string& message_text)
{
    const std::optional<JsonNode> result = WebHost::TryRequest("ui.barcodeRead", WebHost::Arguments(
        [&](JsonWriter& json_writer)
        {
            json_writer.Write("message", message_text);
        }));

    if( result.has_value() )
    {
        std::optional<std::string> barcode = ReadOptionalText(*result, "barcode");

        if( barcode.has_value() )
            return SharableString(std::move(*barcode));
    }

    return SharableString();
}


bool WasmApplicationInterface::AudioPlay(const std::string& file_path, const std::string& message_text)
{
    return ReadBool(WebHost::TryRequest("audio.play", WebHost::Arguments(
        [&](JsonWriter& json_writer)
        {
            json_writer.Write("path", file_path)
                       .Write("url", PortableLocalhost::CreateFileUrl(file_path))
                       .Write("message", message_text);
        })), false);
}


bool WasmApplicationInterface::AudioStartRecording(const std::string& file_path, const std::optional<double> seconds, const std::optional<unsigned int> sampling_rate)
{
    return ReadBool(WebHost::TryRequest("audio.startRecording", WebHost::Arguments(
        [&](JsonWriter& json_writer)
        {
            json_writer.Write("path", file_path)
                       .WriteIfHasValue("seconds", seconds)
                       .WriteIfHasValue("samplingRate", sampling_rate);
        })), false);
}


bool WasmApplicationInterface::AudioStopRecording()
{
    return ReadBool(WebHost::TryRequest("audio.stopRecording"), false);
}


std::unique_ptr<TemporaryFile> WasmApplicationInterface::AudioRecordInteractive(const std::string& message_text, const std::optional<unsigned int> sampling_rate)
{
    auto temporary_file = std::make_unique<TemporaryFile>();

    const bool recorded = ReadBool(WebHost::TryRequest("audio.recordInteractive", WebHost::Arguments(
        [&](JsonWriter& json_writer)
        {
            json_writer.Write("path", temporary_file->GetPath())
                       .Write("message", message_text)
                       .WriteIfHasValue("samplingRate", sampling_rate);
        })), false);

    if( recorded && PortableFunctions::FileIsRegular(temporary_file->GetPath()) )
        return temporary_file;

    return nullptr;
}


// --------------------------------------------------------------------------
// maps and geometry
// --------------------------------------------------------------------------

void WasmApplicationInterface::CreateMapUI(EngineUI::CreateMapUINode& create_map_ui_node)
{
    // the browser has no map of its own, so every mapping engine is one of the HTML ones
    create_map_ui_node.map_ui = std::make_unique<WasmHtmlMapUI>(std::move(create_map_ui_node.mapping_properties));
}


int WasmApplicationInterface::RegisterMap(WasmHtmlMapUI* const map)
{
    const int map_id = m_nextMapId++;
    m_maps.try_emplace(map_id, map);
    return map_id;
}


void WasmApplicationInterface::UnregisterMap(const int map_id)
{
    m_maps.erase(map_id);
}


WasmHtmlMapUI* WasmApplicationInterface::GetMap(const int map_id)
{
    const auto lookup = m_maps.find(map_id);

    return ( lookup != m_maps.cend() ) ? lookup->second :
                                         nullptr;
}


int WasmApplicationInterface::GetMapId(const IMapUI* const map) const
{
    for( const auto& [map_id, registered_map] : m_maps )
    {
        if( static_cast<const IMapUI*>(registered_map) == map )
            return map_id;
    }

    return 0;
}


void WasmApplicationInterface::CapturePolygonTrace(std::unique_ptr<Geometry::Polygon>& captured_polygon, const Geometry::Polygon* const polygon, IMapUI* const map)
{
    CapturePolygon("geometry.tracePolygon", captured_polygon, polygon, map);
}


void WasmApplicationInterface::CapturePolygonWalk(std::unique_ptr<Geometry::Polygon>& captured_polygon, const Geometry::Polygon* const polygon, IMapUI* const map)
{
    CapturePolygon("geometry.walkPolygon", captured_polygon, polygon, map);
}


void WasmApplicationInterface::CapturePolygon(const char* const method, std::unique_ptr<Geometry::Polygon>& captured_polygon,
                                              const Geometry::Polygon* const polygon, IMapUI* const map)
{
    captured_polygon.reset();

    // polygons are exchanged as the coordinates of a GeoJSON polygon: rings of [longitude, latitude]
    const std::optional<JsonNode> result = WebHost::TryRequest(method, WebHost::Arguments(
        [&](JsonWriter& json_writer)
        {
            if( polygon == nullptr )
            {
                json_writer.WriteNull("polygon");
            }

            else
            {
                json_writer.BeginArray("polygon");

                for( const auto& ring : *polygon )
                {
                    json_writer.BeginArray();

                    for( const auto& point : ring )
                    {
                        json_writer.BeginArray()
                                   .Write(point.x)
                                   .Write(point.y)
                                   .EndArray();
                    }

                    json_writer.EndArray();
                }

                json_writer.EndArray();
            }

            const int map_id = GetMapId(map);

            if( map_id != 0 )
            {
                json_writer.Write("mapId", map_id);
            }

            else
            {
                json_writer.WriteNull("mapId");
            }
        }));

    if( !result.has_value() )
        return;

    // the answer is one ring, a list of rings, or a GeoJSON polygon
    JsonNode coordinates = ( result->IsObject() && result->Contains("coordinates") ) ? result->Get("coordinates") :
                           ( result->IsObject() && result->Contains("polygon") )     ? result->Get("polygon") :
                                                                                       *result;

    if( !coordinates.IsArray() || coordinates.GetArray().size() == 0 )
        return;

    auto is_point = [](const JsonNode& node)
    {
        return ( node.IsArray() && node.GetArray().size() >= 2 && node.GetArray()[0].IsNumber() );
    };

    auto read_ring = [&](const JsonNode& ring_node)
    {
        Geometry::Polygon::linear_ring_type ring;

        for( const JsonNode& point_node : ring_node.GetArray() )
        {
            if( is_point(point_node) )
                ring.emplace_back(point_node.GetArray()[0].Get<double>(), point_node.GetArray()[1].Get<double>());
        }

        return ring;
    };

    auto polygon_read = std::make_unique<Geometry::Polygon>();

    if( is_point(coordinates.GetArray()[0]) )
    {
        polygon_read->emplace_back(read_ring(coordinates));
    }

    else
    {
        for( const JsonNode& ring_node : coordinates.GetArray() )
        {
            if( ring_node.IsArray() )
                polygon_read->emplace_back(read_ring(ring_node));
        }
    }

    if( !polygon_read->empty() && !polygon_read->front().empty() )
        captured_polygon = std::move(polygon_read);
}


// --------------------------------------------------------------------------
// the userbar and the engine's requests to the user interface
// --------------------------------------------------------------------------

void WasmApplicationInterface::CreateUserbar(std::unique_ptr<Userbar>& userbar)
{
    userbar = std::make_unique<WasmUserbar>();
}


LRESULT WasmApplicationInterface::RunEngineUIProcessor(const WPARAM wParam, const LPARAM lParam)
{
    return m_engineUIProcessor.ProcessMessage(wParam, lParam);
}
