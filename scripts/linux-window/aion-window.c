/* aion-window: minimal native WebKitGTK window for the AION app.
 * Own process, own window - does not touch the user's browser.
 * Build: gcc -O2 $(pkg-config --cflags --libs gtk+-3.0 webkit2gtk-4.1) -o aion-window aion-window.c
 */
#include <gtk/gtk.h>
#include <webkit2/webkit2.h>
#include <string.h>
#include <stdio.h>

int main(int argc, char **argv) {
    for (int i = 1; i < argc; i++) {
        if (strcmp(argv[i], "--version") == 0 || strcmp(argv[i], "-v") == 0) {
            printf("aion-window 1.0.0\n");
            return 0;
        }
    }

    const char *url = argc > 1 ? argv[1] : "http://127.0.0.1:5050/";

    gtk_init(&argc, &argv);

    GtkWidget *window = gtk_window_new(GTK_WINDOW_TOPLEVEL);
    gtk_window_set_title(GTK_WINDOW(window), "AION");
    gtk_window_set_default_size(GTK_WINDOW(window), 1280, 820);
    gtk_window_set_position(GTK_WINDOW(window), GTK_WIN_POS_CENTER);

    WebKitWebView *web_view = WEBKIT_WEB_VIEW(webkit_web_view_new());
    gtk_container_add(GTK_CONTAINER(window), GTK_WIDGET(web_view));

    g_signal_connect(window, "destroy", G_CALLBACK(gtk_main_quit), NULL);

    webkit_web_view_load_uri(web_view, url);
    gtk_widget_show_all(window);
    gtk_main();
    return 0;
}
