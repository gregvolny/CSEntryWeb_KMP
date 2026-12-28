#pragma once

#include <zAction/WebController.h>


// The Action Invoker for the pages that the host shows in frames: dialogs, question text and the pages
// that logic displays. The host creates a web view here for each page that uses the Action Invoker,
// passes on the messages that the page's Action Invoker script posts, and releases the web view when the
// page goes away. The Android version does the same in its JNI layer.

struct ActionInvokerWebView
{
    std::shared_ptr<ActionInvoker::Runtime> runtime;
    std::unique_ptr<ActionInvoker::WebController> web_controller;
};


namespace WasmActionInvoker
{
    struct Response
    {
        // the request that an asynchronous call answers; the page's script pairs it with a Promise
        std::optional<int> request_id;

        // the response as JSON; unset if the web view was released while the action was running
        SharableString text;
    };

    // Processes a message that the Action Invoker script of a page posted.
    Response ProcessMessage(int web_view_id, std::string message, bool async_call, bool called_by_old_CSPro_object);

    // Stops the actions of a web view and forgets it.
    void ReleaseWebView(int web_view_id);

    // Runs an action by name for the page that hosts the engine, which is trusted in the way that logic is,
    // so no access token is asked for. The arguments are JSON text, or empty for none.
    ActionInvoker::Result RunAction(const std::string& action_name, const std::string& arguments_json);

    // Runs one or more actions given in the JSON form that CSCode and the Action Invoker activity of the
    // Android version use, and returns the results as JSON.
    std::string RunActions(std::string_view actions_json, bool abort_on_exception);
}
