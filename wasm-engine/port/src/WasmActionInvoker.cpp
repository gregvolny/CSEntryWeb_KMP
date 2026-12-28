#include "StdAfx.h"
#include "WasmActionInvoker.h"
#include "Host.h"
#include "WasmApplicationInterface.h"
#include <zToolsO/base64.h>
#include <zToolsO/ExceptionHolder.h>
#include <zToolsO/UniqueId.h>
#include <zAction/JsonExecutor.h>
#include <zAction/Listener.h>
#include <zAction/PortableRunner.h>


namespace
{
    std::string WebViewArguments(const int web_view_id, const std::function<void(JsonWriter&)>& callback = { })
    {
        return WebHost::Arguments(
            [&](JsonWriter& json_writer)
            {
                json_writer.Write("webViewId", web_view_id);

                if( callback )
                    callback(json_writer);
            });
    }


    // a host that has no opinion answers null, which is passed on to the Action Invoker as "not handled"
    std::optional<bool> ReadOptionalBool(const std::optional<JsonNode>& result)
    {
        if( result.has_value() && result->IsBoolean() )
            return result->Get<bool>();

        return std::nullopt;
    }


    // --------------------------------------------------------------------------
    // WebViewListener
    //
    // Registered while a message from a web view is processed; it passes the
    // actions that are about the web view itself on to the host.
    // --------------------------------------------------------------------------

    class WebViewListener : public ActionInvoker::Listener
    {
    public:
        explicit WebViewListener(const int web_view_id)
            :   m_webViewId(web_view_id)
        {
        }

        SharableString OnGetDisplayOptions(ActionInvoker::Caller& caller) override
        {
            const std::optional<JsonNode> result = WebHost::TryCall("webview.getDisplayOptions", Arguments(caller));

            if( !result.has_value() || result->IsNull() || result->IsEmpty() )
                return SharableString();

            // the options as JSON text, or as an object
            return result->IsString() ? SharableString(result->Get<std::string>()) :
                                        SharableString(result->GetNodeAsString());
        }

        std::optional<bool> OnSetDisplayOptions(const JsonNode& json_node, ActionInvoker::Caller& caller) override
        {
            return ReadOptionalBool(WebHost::TryCall("webview.setDisplayOptions", Arguments(caller,
                [&](JsonWriter& json_writer)
                {
                    json_writer.Key("displayOptions");
                    json_writer.Write(json_node);
                })));
        }

        std::optional<bool> OnClose(CloseResult& close_result, ActionInvoker::Caller& caller) override
        {
            const std::optional<bool> window_closed = ReadOptionalBool(WebHost::TryCall("webview.close", Arguments(caller,
                [&](JsonWriter& json_writer)
                {
                    // the result is given as JSON text, as the dialog functions of the engine expect it
                    if( std::holds_alternative<const JsonNode>(close_result) )
                    {
                        json_writer.Write("result", std::get<const JsonNode>(close_result).GetNodeAsString());
                    }

                    else
                    {
                        json_writer.WriteNull("result");
                    }
                })));

            // if the window was closed via an exception, pass this to the topmost ExceptionHolder
            if( window_closed == true && std::holds_alternative<std::unique_ptr<const ActionInvoker::Exception>>(close_result) )
            {
                ASSERT(std::get<std::unique_ptr<const ActionInvoker::Exception>>(close_result) != nullptr);

                ExceptionHolder* const exception_holder = WasmApplicationInterface::GetInstance().GetTopmostExceptionHolder();

                if( exception_holder != nullptr )
                    exception_holder->AddActionInvokerException(std::move(std::get<std::unique_ptr<const ActionInvoker::Exception>>(close_result)));
            }

            return window_closed;
        }

        bool OnEngineProgramControlExecuted() override
        {
            return ReadOptionalBool(WebHost::TryCall("webview.engineProgramControlExecuted", WebViewArguments(m_webViewId))).value_or(false);
        }

    private:
        std::string Arguments(const ActionInvoker::Caller& caller, const std::function<void(JsonWriter&)>& callback = { }) const
        {
            return WebViewArguments(m_webViewId,
                [&](JsonWriter& json_writer)
                {
                    json_writer.Write("callerId", caller.GetCallerId());

                    if( callback )
                        callback(json_writer);
                });
        }

    private:
        int m_webViewId;
    };


    // --------------------------------------------------------------------------
    // HostCaller
    //
    // The page that hosts the engine runs actions as the application itself.
    // --------------------------------------------------------------------------

    class HostCaller : public ActionInvoker::Caller
    {
    public:
        HostCaller()
            :   m_callerId(UniqueId::CreateInt())
        {
        }

        int GetCallerId() const override
        {
            return m_callerId;
        }

        CancelFlag& GetCancelFlag() override
        {
            return m_cancelFlag;
        }

        std::string GetRootDirectory() override
        {
            // the directory of the application that is running, or else where the applications are kept
            const std::string& working_directory = PlatformInterface::GetInstance()->GetWorkingDirectory();

            return !working_directory.empty() ? working_directory :
                                                PlatformInterface::GetInstance()->GetCSEntryDirectory();
        }

    private:
        int m_callerId;
        CancelFlag m_cancelFlag;
    };


    // the form that the engine gives the answer to an asynchronous call in, as script for a web view to run
    constexpr std::string_view AsyncResponsePrefix_sv = "CSProActionInvoker.$Impl.processAsyncResponse(";
    constexpr std::string_view AsyncResponseSuffix_sv = ");";


    // tells the actions of a web view to stop, without waiting for them
    template<typename T>
    void CancelActions(T& web_controller)
    {
        if constexpr( requires { web_controller.CancelActionsInProgress(); } )
        {
            web_controller.CancelActionsInProgress();
        }

        // an engine source without that function: the flag that it sets is set here
        else
        {
            web_controller.GetCaller().GetCancelFlag() = true;
        }
    }


    template<typename CF>
    auto RunHostService(const char* const service_description, CF callback_function)
    {
        try
        {
            return callback_function();
        }

        catch( const WebHost::Exception& exception )
        {
            if( exception.IsUnsupported() )
                throw CSProException("%s not available in this web page.", service_description);

            throw;
        }
    }
}



// --------------------------------------------------------------------------
// WasmApplicationInterface
// --------------------------------------------------------------------------

int WasmApplicationInterface::ActionInvokerCreateWebView(SharableString access_token_override)
{
    const int web_view_id = UniqueId::CreateInt();
    auto web_controller = std::make_unique<ActionInvoker::WebController>(web_view_id, nullptr);

    if( access_token_override.IsSet() )
        web_controller->GetCaller().AddAccessTokenOverride(std::move(access_token_override));

    m_actionInvokerWebViews.try_emplace(web_view_id, std::make_shared<ActionInvokerWebView>(
        ActionInvokerWebView
        {
            ObjectTransporter::GetActionInvokerRuntime(),
            std::move(web_controller)
        }));

    return web_view_id;
}


std::shared_ptr<ActionInvokerWebView> WasmApplicationInterface::ActionInvokerGetWebView(const int web_view_id, const bool release_web_view)
{
    const auto& lookup = m_actionInvokerWebViews.find(web_view_id);

    if( lookup == m_actionInvokerWebViews.cend() )
        return nullptr;

    std::shared_ptr<ActionInvokerWebView> web_view = lookup->second;

    if( release_web_view )
        m_actionInvokerWebViews.erase(lookup);

    return web_view;
}



// --------------------------------------------------------------------------
// WasmActionInvoker
// --------------------------------------------------------------------------

WasmActionInvoker::Response WasmActionInvoker::ProcessMessage(const int web_view_id, std::string message, const bool async_call,
                                                              const bool called_by_old_CSPro_object)
{
    // holding the web view here keeps it alive if the host releases it while the action is running
    const std::shared_ptr<ActionInvokerWebView> web_view = WasmApplicationInterface::GetInstance().ActionInvokerGetWebView(web_view_id, false);

    if( web_view == nullptr )
        throw CSProException("The Action Invoker was called by a web view that is not registered with the engine (%d).", web_view_id);

    const int message_id = web_view->web_controller->PushMessage(std::move(message), called_by_old_CSPro_object);

    const ActionInvoker::ListenerHolder listener_holder = web_view->runtime->RegisterListener(std::make_shared<WebViewListener>(web_view_id));

    Response response;
    response.text = web_view->web_controller->ProcessMessage(message_id, async_call);

    // the answer to an asynchronous call comes as script; the host gets the request and the response instead
    if( response.text.IsSet() && async_call && !called_by_old_CSPro_object )
    {
        const std::string_view text_sv = *response.text;
        const size_t comma_pos = text_sv.find(',', AsyncResponsePrefix_sv.length());

        if( text_sv.starts_with(AsyncResponsePrefix_sv) && text_sv.ends_with(AsyncResponseSuffix_sv) && comma_pos != std::string_view::npos )
        {
            const std::string_view request_id_sv = text_sv.substr(AsyncResponsePrefix_sv.length(), comma_pos - AsyncResponsePrefix_sv.length());
            const std::string_view response_json_string_sv = text_sv.substr(comma_pos + 1, text_sv.length() - comma_pos - 1 - AsyncResponseSuffix_sv.length());

            response.request_id = std::atoi(std::string(request_id_sv).c_str());
            response.text = Json::Parse(response_json_string_sv).Get<std::string>();
        }

        else
        {
            ASSERT(false);
        }
    }

    return response;
}


void WasmActionInvoker::ReleaseWebView(const int web_view_id)
{
    const std::shared_ptr<ActionInvokerWebView> web_view = WasmApplicationInterface::GetInstance().ActionInvokerGetWebView(web_view_id, true);

    if( web_view == nullptr )
        return;

    // An action of this web view that is waiting (for a dialog, or for a server) is told to stop and
    // finishes in its own call, which holds the web view until then. The engine runs on one thread
    // here, so waiting for the action in this call, as the other platforms do, would never end.
    CancelActions(*web_view->web_controller);

    WebHost::Signal();
}


ActionInvoker::Result WasmActionInvoker::RunAction(const std::string& action_name, const std::string& arguments_json)
{
    const std::unique_ptr<JsonStringWriter> json_writer = Json::CreateStringWriter();

    json_writer->BeginObject();
    json_writer->Write("action", action_name);

    if( !SO::IsWhitespace(arguments_json) )
    {
        json_writer->Key("arguments");
        json_writer->Write(Json::Parse(arguments_json));
    }

    json_writer->EndObject();

    HostCaller caller;

    return ObjectTransporter::GetActionInvokerRuntime()->ProcessAction(ActionInvoker::Action::execute, json_writer->GetString(), caller);
}


std::string WasmActionInvoker::RunActions(const std::string_view actions_json, const bool abort_on_exception)
{
    try
    {
        HostCaller caller;
        ActionInvoker::JsonExecutor json_executor(false);

        json_executor.ParseActions(actions_json);
        json_executor.SetAbortOnException(abort_on_exception);
        json_executor.RunActions(caller);

        return *json_executor.ReleaseResultsJson();
    }

    catch( const CSProException& exception )
    {
        return *ActionInvoker::JsonResponse(exception).GetResponseText();
    }
}



// --------------------------------------------------------------------------
// ActionInvoker::WebListener
// (the functions that each platform defines)
// --------------------------------------------------------------------------

void ActionInvoker::WebListener::OnSetWebViewOptions(const std::vector<WebViewPermission>* const permissions)
{
    if( permissions == nullptr )
        return;

    WebHost::TryCall("webview.setOptions", WebViewArguments(m_callerId,
        [&](JsonWriter& json_writer)
        {
            json_writer.BeginArray("permissions");

            for( const WebViewPermission permission : *permissions )
            {
                json_writer.Write(( permission == WebViewPermission::Camera )      ? "camera" :
                                  ( permission == WebViewPermission::Geolocation ) ? "geolocation" :
                                  ( permission == WebViewPermission::Microphone )  ? "microphone" :
                                                                                     "web_storage");
            }

            json_writer.EndArray();
        }));
}


void ActionInvoker::WebListener::OnPostWebMessage(const std::string& message, const std::optional<std::string>& target_origin)
{
    WebHost::Call("webview.postMessage", WebViewArguments(m_callerId,
        [&](JsonWriter& json_writer)
        {
            json_writer.Write("message", message);

            if( target_origin.has_value() )
            {
                json_writer.Write("targetOrigin", *target_origin);
            }

            else
            {
                json_writer.WriteNull("targetOrigin");
            }
        }));
}


void ActionInvoker::WebListener::OnLogDebugMessage(const std::string& message)
{
    const std::optional<JsonNode> result = WebHost::TryCall("webview.log", WebViewArguments(m_callerId,
        [&](JsonWriter& json_writer)
        {
            json_writer.Write("message", message);
        }));

    // with no host to show it in the console of the web view, the message goes to the console of the page
    if( !result.has_value() )
        printf("%s\n", message.c_str());
}



// --------------------------------------------------------------------------
// ActionInvoker::PortableRunner
// (the services that each platform provides to actions)
// --------------------------------------------------------------------------

SharableString ActionInvoker::PortableRunner::Clipboard_GetText()
{
    return RunHostService("The clipboard is",
        [&]() -> SharableString
        {
            const JsonNode result = WebHost::Request("clipboard.getText");

            return result.IsString() ? SharableString(result.Get<std::string>()) :
                                       SharableString();
        });
}


void ActionInvoker::PortableRunner::Clipboard_PutText(const std::string_view text_sv)
{
    RunHostService("The clipboard is",
        [&]()
        {
            WebHost::Request("clipboard.putText", WebHost::Arguments(
                [&](JsonWriter& json_writer)
                {
                    json_writer.Write("text", text_sv);
                }));
        });
}


void ActionInvoker::PortableRunner::System_CreateShortcut(const std::string& shortcut_id, const std::string& target_file_path,
                                                          const std::optional<std::string>& icon_file_path,
                                                          const std::string& label, const std::optional<std::string>& long_label)
{
    RunHostService("Shortcuts are",
        [&]()
        {
            WebHost::Request("system.createShortcut", WebHost::Arguments(
                [&](JsonWriter& json_writer)
                {
                    json_writer.Write("id", shortcut_id);
                    json_writer.Write("targetPath", target_file_path);
                    json_writer.WriteIfHasValue("iconPath", icon_file_path);
                    json_writer.Write("label", label);
                    json_writer.WriteIfHasValue("longLabel", long_label);
                }));
        });
}


std::vector<std::tuple<std::string, std::string>> ActionInvoker::PortableRunner::System_ShowSelectDocumentDialog(const std::vector<std::string>& mime_types,
                                                                                                                 const bool multiple)
{
    ASSERT(!mime_types.empty());

    // the host copies each document that the user chooses into the engine's files and answers with
    // an array of { path, name }; null means that the user chose nothing
    const JsonNode result = RunHostService("Choosing a document is",
        [&]()
        {
            return WebHost::Request("system.selectDocument", WebHost::Arguments(
                [&](JsonWriter& json_writer)
                {
                    json_writer.BeginArray("mimeTypes");

                    for( const std::string& mime_type : mime_types )
                        json_writer.Write(mime_type);

                    json_writer.EndArray();

                    json_writer.Write("multiple", multiple);
                }));
        });

    std::vector<std::tuple<std::string, std::string>> paths_and_names;

    auto add_document = [&](const JsonNode& document_node)
    {
        std::string path = document_node.Get<std::string>("path");
        std::string name = document_node.Contains("name") ? document_node.Get<std::string>("name") :
                                                            PortableFunctions::PathGetFilename(path);

        paths_and_names.emplace_back(std::move(path), std::move(name));
    };

    if( result.IsArray() )
    {
        for( const JsonNode& document_node : result.GetArray() )
        {
            add_document(document_node);

            if( !multiple )
                break;
        }
    }

    else if( result.IsObject() )
    {
        add_document(result);
    }

    return paths_and_names;
}


#ifdef CSWEB_ENGINE_HAS_GEOLOCATION_READER

std::wstring ActionInvoker::PortableRunner::Geolocation_Read(const int timeout_ms, const int desired_accuracy)
{
    // GpsRead takes its wait in milliseconds, as the action gives it (the gps function of logic passes
    // its seconds times a thousand). Zero would mean "do not wait at all", so the least asked for is one.
    const CString reading = WasmApplicationInterface::GetInstance().GpsRead(std::max(1, timeout_ms), desired_accuracy, std::nullopt);

    return std::wstring(reading.GetString(), reading.GetLength());
}


std::wstring ActionInvoker::PortableRunner::Geolocation_ReadLast()
{
    const CString reading = WasmApplicationInterface::GetInstance().GpsReadLast();

    return std::wstring(reading.GetString(), reading.GetLength());
}


void ActionInvoker::PortableRunner::SetGeolocationReader(GeolocationReader /*reader*/)
{
    // Windows desktop only; here a position is read through the host (WasmApplicationInterface::GpsRead)
}

#endif // CSWEB_ENGINE_HAS_GEOLOCATION_READER


// --------------------------------------------------------------------------
// Serial
//
// A serial port here is one that the browser lets the page use (the Web Serial
// API, where the browser has it). The host does the work; the bytes cross as
// Base64 text. A host that does not offer serial ports is reported by name.
// --------------------------------------------------------------------------

#ifdef CSWEB_ENGINE_HAS_SERIAL

std::string ActionInvoker::PortableRunner::Serial_ListPorts()
{
    return RunHostService("Serial ports are",
        [&]()
        {
            const JsonNode result = WebHost::Request("serial.listPorts");

            return result.IsArray() ? result.GetNodeAsString() :
                                      std::string("[]");
        });
}


int64_t ActionInvoker::PortableRunner::Serial_Open(const std::string& open_arguments_json)
{
    return RunHostService("Serial ports are",
        [&]()
        {
            const JsonNode result = WebHost::Request("serial.open", open_arguments_json);

            if( !result.IsNumber() )
                throw CSProException("The serial port could not be opened.");

            return static_cast<int64_t>(result.GetDouble());
        });
}


size_t ActionInvoker::PortableRunner::Serial_Write(const int64_t handle, const void* const data, const size_t size)
{
    return RunHostService("Serial ports are",
        [&]()
        {
            const JsonNode result = WebHost::Request("serial.write", WebHost::Arguments(
                [&](JsonWriter& json_writer)
                {
                    json_writer.Write("handle", static_cast<double>(handle));
                    json_writer.Write("data", Base64::Encode(data, size));
                }));

            // a host that does not count the bytes wrote them all
            return result.IsNumber() ? static_cast<size_t>(result.GetDouble()) :
                                       size;
        });
}


std::vector<std::byte> ActionInvoker::PortableRunner::Serial_Read(const int64_t handle, const size_t max_bytes, const int timeout_ms)
{
    return RunHostService("Serial ports are",
        [&]()
        {
            const JsonNode result = WebHost::Request("serial.read", WebHost::Arguments(
                [&](JsonWriter& json_writer)
                {
                    json_writer.Write("handle", static_cast<double>(handle));
                    json_writer.Write("maxBytes", static_cast<double>(max_bytes));
                    json_writer.Write("timeout", timeout_ms);
                }));

            // nothing arrived before the timeout
            if( !result.IsString() )
                return std::vector<std::byte>();

            std::vector<std::byte> bytes = Base64::DecodeToBuffer(result.Get<std::string>());

            if( bytes.size() > max_bytes )
                bytes.resize(max_bytes);

            return bytes;
        });
}


void ActionInvoker::PortableRunner::Serial_Close(const int64_t handle)
{
    // not thrown from: this is called by a destructor
    WebHost::TryCall("serial.close", WebHost::Arguments(
        [&](JsonWriter& json_writer)
        {
            json_writer.Write("handle", static_cast<double>(handle));
        }));
}

#endif // CSWEB_ENGINE_HAS_SERIAL


#ifdef CSWEB_ENGINE_HAS_WIFI_P2P

SharableString ActionInvoker::PortableRunner::WifiP2p_Call(const std::string& /*method*/, const std::string& /*arguments_json*/)
{
    // a web page cannot use Wi-Fi Direct
    return SharableString(std::string("{\"ok\":true,\"supported\":false}"));
}

#endif


#ifdef CSWEB_ENGINE_HAS_MULTICAST_LOCK

void ActionInvoker::PortableRunner::Network_MulticastLock(bool /*acquire*/)
{
    // nothing to hold in a browser
}

#endif
