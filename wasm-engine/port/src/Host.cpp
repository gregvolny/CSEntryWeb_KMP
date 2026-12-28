#include "StdAfx.h"
#include "Host.h"
#include <emscripten/stack.h>
#include <emscripten/threading.h>
#include <cerrno>
#include <cmath>
#include <ctime>


extern "C"
{
    int csweb_task_enter();
    void csweb_task_leave(int task);
    int csweb_task_is_top(int task);
    void csweb_task_wait_until_top(int task);

    int csweb_host_has(const char* method);
    char* csweb_host_call(const char* method, const char* arguments_json);
    char* csweb_host_call_async(int task, const char* method, const char* arguments_json);

    int csweb_blob_size(int id);
    int csweb_blob_read(int id, void* destination, int offset, int length);
    void csweb_blob_free(int id);

    char* csweb_http_request(int task, const char* request_json, const void* body, int body_length);
    char* csweb_http_read(int task, int request_id);
    void csweb_http_close(int request_id);
    void csweb_http_cancel_all();

    void csweb_pause(int task, int milliseconds);
    int csweb_wait_for_signal(int task, int milliseconds);
    void csweb_signal();

    void _emscripten_stack_restore(void* stack_pointer);
}


namespace
{
    // the task that the running code belongs to (0 when the engine was entered by a call that cannot wait)
    int CurrentTask = 0;


    // Runs after the engine resumes from a wait.
    //
    // All calls into the engine share one C stack in linear memory, so a call may only continue once the
    // calls that started after it have finished. The host arranges that before it resumes a call, but one
    // more call can start in the moment between its decision and the resumption. If that happened, this
    // waits again. It is called with no locals in memory, so that waiting again leaves nothing on the
    // stack of the call that is ahead of this one.
    __attribute__((noinline)) void ResumeInOrder(const int task, const uintptr_t stack_pointer)
    {
        while( csweb_task_is_top(task) == 0 )
            csweb_task_wait_until_top(task);

        _emscripten_stack_restore(reinterpret_cast<void*>(stack_pointer));
        CurrentTask = task;
    }


    __attribute__((noinline)) char* Wait(const int task, const char* const method, const char* const arguments_json)
    {
        const uintptr_t stack_pointer = emscripten_stack_get_current();
        char* const envelope = csweb_host_call_async(task, method, arguments_json);
        ResumeInOrder(task, stack_pointer);
        return envelope;
    }


    __attribute__((noinline)) char* WaitForHttp(const int task, const char* const request_json, const void* const body, const int body_length)
    {
        const uintptr_t stack_pointer = emscripten_stack_get_current();
        char* const envelope = csweb_http_request(task, request_json, body, body_length);
        ResumeInOrder(task, stack_pointer);
        return envelope;
    }


    __attribute__((noinline)) void WaitForPause(const int task, const int milliseconds)
    {
        const uintptr_t stack_pointer = emscripten_stack_get_current();
        csweb_pause(task, milliseconds);
        ResumeInOrder(task, stack_pointer);
    }


    __attribute__((noinline)) bool WaitForSignalWorker(const int task, const int milliseconds)
    {
        const uintptr_t stack_pointer = emscripten_stack_get_current();
        const int signaled = csweb_wait_for_signal(task, milliseconds);
        ResumeInOrder(task, stack_pointer);
        return ( signaled != 0 );
    }


    __attribute__((noinline)) char* WaitForHttpBody(const int task, const int request_id)
    {
        const uintptr_t stack_pointer = emscripten_stack_get_current();
        char* const envelope = csweb_http_read(task, request_id);
        ResumeInOrder(task, stack_pointer);
        return envelope;
    }


    JsonNode ReadEnvelope(char* const envelope_text, const char* const method)
    {
        if( envelope_text == nullptr )
            throw WebHost::Exception(FormatText("The host gave no answer to '%s'.", method), false, false);

        const std::unique_ptr<char, decltype(&free)> envelope_holder(envelope_text, &free);
        const JsonNode envelope = Json::Parse(envelope_text);

        if( !envelope.GetOrDefault("ok", false) )
        {
            throw WebHost::Exception(envelope.GetOrDefault("error", std::string("The host reported an error.")),
                                     envelope.GetOrDefault("unsupported", false),
                                     envelope.GetOrDefault("canceled", false));
        }

        return envelope.GetOrEmpty("value");
    }


    void EnsureCanWait(const char* const method)
    {
        if( CurrentTask == 0 )
        {
            throw WebHost::Exception(FormatText("'%s' has to wait for the user or the browser, and the engine was called in a way that cannot wait. "
                                                "From a web page, use the asynchronous form of the Action Invoker function (its name ends in Async).", method),
                                     false, false);
        }
    }
}


// --------------------------------------------------------------------------
// Task
// --------------------------------------------------------------------------

WebHost::Task::Task()
    :   m_id(csweb_task_enter()),
        m_previousId(CurrentTask)
{
    CurrentTask = m_id;
}


WebHost::Task::~Task()
{
    csweb_task_leave(m_id);
    CurrentTask = m_previousId;
}


bool WebHost::Task::CanWait()
{
    return ( CurrentTask != 0 );
}


// --------------------------------------------------------------------------
// ImmediateCall
// --------------------------------------------------------------------------

WebHost::ImmediateCall::ImmediateCall()
    :   m_previousId(CurrentTask)
{
    CurrentTask = 0;
}


WebHost::ImmediateCall::~ImmediateCall()
{
    CurrentTask = m_previousId;
}


// --------------------------------------------------------------------------
// calls
// --------------------------------------------------------------------------

bool WebHost::Has(const char* const method)
{
    return ( csweb_host_has(method) != 0 );
}


JsonNode WebHost::Call(const char* const method, const std::string_view arguments_json/* = Json::Text::EmptyObject_sv*/)
{
    const std::string arguments(arguments_json);
    return ReadEnvelope(csweb_host_call(method, arguments.c_str()), method);
}


JsonNode WebHost::CallAndWait(const char* const method, const std::string_view arguments_json/* = Json::Text::EmptyObject_sv*/)
{
    EnsureCanWait(method);

    const std::string arguments(arguments_json);
    return ReadEnvelope(Wait(CurrentTask, method, arguments.c_str()), method);
}


JsonNode WebHost::Request(const char* const method, const std::string_view arguments_json/* = Json::Text::EmptyObject_sv*/)
{
    return ( CurrentTask != 0 ) ? CallAndWait(method, arguments_json) :
                                  Call(method, arguments_json);
}


std::optional<JsonNode> WebHost::TryCall(const char* const method, const std::string_view arguments_json/* = Json::Text::EmptyObject_sv*/)
{
    try
    {
        return Call(method, arguments_json);
    }

    catch( const CSProException& )
    {
        return std::nullopt;
    }
}


std::optional<JsonNode> WebHost::TryCallAndWait(const char* const method, const std::string_view arguments_json/* = Json::Text::EmptyObject_sv*/)
{
    try
    {
        return CallAndWait(method, arguments_json);
    }

    catch( const CSProException& )
    {
        return std::nullopt;
    }
}


std::optional<JsonNode> WebHost::TryRequest(const char* const method, const std::string_view arguments_json/* = Json::Text::EmptyObject_sv*/)
{
    try
    {
        return Request(method, arguments_json);
    }

    catch( const CSProException& )
    {
        return std::nullopt;
    }
}


// --------------------------------------------------------------------------
// waiting without the host
// --------------------------------------------------------------------------

bool WebHost::Pause(const int milliseconds/* = 0*/)
{
    if( CurrentTask == 0 )
        return false;

    WaitForPause(CurrentTask, std::max(milliseconds, 0));
    return true;
}


bool WebHost::WaitForSignal(const int milliseconds)
{
    if( CurrentTask == 0 )
        return false;

    return WaitForSignalWorker(CurrentTask, milliseconds);
}


void WebHost::Signal()
{
    csweb_signal();
}


// The C library's nanosleep keeps the processor busy until the time has passed, which in a browser freezes
// the page. The engine sleeps between attempts to reach a server and while it waits for a lock, so this
// definition, which the linker uses in place of the library's, hands the time to the browser when the
// engine can wait. usleep, sleep and std::this_thread::sleep_for all end in nanosleep.
extern "C" int nanosleep(const struct timespec* const request, struct timespec* const remaining)
{
    if( request == nullptr || request->tv_sec < 0 || request->tv_nsec < 0 || request->tv_nsec > 999999999L )
    {
        errno = EINVAL;
        return -1;
    }

    const double milliseconds = std::min(request->tv_sec * 1000.0 + request->tv_nsec / 1e6, 2147483647.0);

    if( !WebHost::Pause(static_cast<int>(std::ceil(milliseconds))) )
        emscripten_thread_sleep(milliseconds);

    if( remaining != nullptr )
    {
        remaining->tv_sec = 0;
        remaining->tv_nsec = 0;
    }

    return 0;
}


// for the engine's own sources that wait for another call into the engine (zAction/MessageBus.cpp)
extern "C" int csweb_engine_wait_for_signal(const int timeout_milliseconds)
{
    return WebHost::WaitForSignal(timeout_milliseconds) ? 1 : 0;
}


extern "C" void csweb_engine_signal()
{
    WebHost::Signal();
}


// --------------------------------------------------------------------------
// Blob
// --------------------------------------------------------------------------

WebHost::Blob::Blob(const int id)
    :   m_id(id),
        m_size(static_cast<size_t>(std::max(csweb_blob_size(id), 0)))
{
}


WebHost::Blob::~Blob()
{
    csweb_blob_free(m_id);
}


size_t WebHost::Blob::Read(void* const buffer, const size_t offset, const size_t length) const
{
    return static_cast<size_t>(csweb_blob_read(m_id, buffer, static_cast<int>(offset), static_cast<int>(length)));
}


std::vector<std::byte> WebHost::Blob::ReadAll() const
{
    std::vector<std::byte> content(m_size);

    if( m_size != 0 )
        content.resize(Read(content.data(), 0, m_size));

    return content;
}


// --------------------------------------------------------------------------
// HTTP
// --------------------------------------------------------------------------

WebHost::HttpResult WebHost::HttpRequest(const std::string_view request_json, const void* const body, const size_t body_size)
{
    EnsureCanWait("http.request");

    const std::string request(request_json);
    const JsonNode response = ReadEnvelope(WaitForHttp(CurrentTask, request.c_str(), body, static_cast<int>(body_size)), "http.request");

    return HttpResult
    {
        response.Get<int>("status"),
        response.GetOrDefault("headers", std::vector<std::string>()),
        std::make_shared<HttpBody>(response.Get<int>("id"))
    };
}


WebHost::HttpBody::HttpBody(const int request_id)
    :   m_requestId(request_id),
        m_finished(false)
{
}


WebHost::HttpBody::~HttpBody()
{
    csweb_http_close(m_requestId);
}


std::unique_ptr<WebHost::Blob> WebHost::HttpBody::Read()
{
    if( m_finished )
        return nullptr;

    EnsureCanWait("http.request");

    const JsonNode blob_id = ReadEnvelope(WaitForHttpBody(CurrentTask, m_requestId), "http.request");
    const int id = blob_id.IsNumber() ? blob_id.Get<int>() : 0;

    if( id == 0 )
    {
        m_finished = true;
        return nullptr;
    }

    return std::make_unique<Blob>(id);
}


void WebHost::CancelHttpRequests()
{
    csweb_http_cancel_all();
}
